import { createHash, randomUUID } from "node:crypto"
import { isTarget, modelKey } from "./model.js"

const maxBytes = 1024 * 1024
const maxAge = 5 * 60 * 1000
const hash = (value) => createHash("sha256").update(value).digest("hex")

function textParts(value) {
  if (typeof value === "string") return [value]
  if (!Array.isArray(value)) return []
  return value.flatMap((part) => part && ["text", "input_text"].includes(part.type) && typeof part.text === "string" ? [part.text] : [])
}

// Deliberately inspect instruction fields only, never user/tool/assistant text.
export function instructionSummary(body, expected) {
  if (!Array.isArray(expected) || !expected.length || expected.some((part) => typeof part !== "string" || !part.trim())) {
    return { state: "unknown", reason: "empty_expected_instructions" }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return { state: "unknown", reason: "unsupported_body" }
  const value = body.type === "response.create" && body.response && typeof body.response === "object" ? body.response : body
  let protocol = "unknown"
  const fields = [], parts = []
  if (typeof value.instructions === "string") { fields.push("instructions"); parts.push(value.instructions); protocol = "responses" }
  if (value.system !== undefined) { fields.push("system"); parts.push(...textParts(value.system)); protocol = "system-field" }
  for (const field of ["input", "messages"]) {
    if (!Array.isArray(value[field])) continue
    fields.push(field)
    protocol = field === "input" ? "responses" : "chat-completions"
    for (const message of value[field]) {
      if (message && ["system", "developer"].includes(message.role)) parts.push(...textParts(message.content))
    }
  }
  if (!fields.length) return { state: "unknown", reason: "unsupported_instruction_layout" }
  const text = parts.join("\n")
  let end = 0, inOrder = true, found = 0
  const occupied = []
  // Count distinct, nonoverlapping occurrences, including identical sections.
  // Prefer longer sections so a nested substring cannot prove another section.
  for (const section of [...expected].sort((a, b) => b.length - a.length)) {
    let at = text.indexOf(section)
    while (at >= 0 && occupied.some(([start, end]) => at < end && at + section.length > start)) at = text.indexOf(section, at + 1)
    if (at >= 0) { found++; occupied.push([at, at + section.length]) }
  }
  for (const section of expected) {
    const at = text.indexOf(section, end)
    if (at < 0) inOrder = false
    else end = at + section.length
  }
  return { state: "observed", protocol, fields, instructionBytes: Buffer.byteLength(text), instructionSha256: hash(text),
    expectedSections: expected.length, foundSections: found, inOrder,
    presence: found === expected.length ? "complete" : found ? "partial" : "absent" }
}

async function requestBody(request) {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return { state: "unknown", reason: "non_json_request" }
  const length = Number(request.headers.get("content-length"))
  if (Number.isFinite(length) && length > maxBytes) return { state: "unknown", reason: "body_limit" }
  const reader = request.clone().body?.getReader()
  if (!reader) return { state: "unknown", reason: "empty_request" }
  let timer
  try {
    const read = async () => {
      let bytes = 0
      const chunks = []
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > maxBytes) return { state: "unknown", reason: "body_limit" }
        chunks.push(value)
      }
      try { return { body: JSON.parse(Buffer.concat(chunks).toString("utf8")) } }
      catch { return { state: "unknown", reason: "invalid_json" } }
    }
    return await Promise.race([read(), new Promise((resolve) => {
      timer = setTimeout(() => resolve({ state: "unknown", reason: "inspection_timeout" }), 200)
    })])
  } finally {
    clearTimeout(timer)
    // Cancelling a clone tee can wait for the original consumer. Never await it
    // before native dispatch, and never cancel or replace the original stream.
    void reader.cancel().catch(() => {})
  }
}

export function createTransportDiagnostics(state, registry, active, clock = Date.now) {
  const records = new Map(), capabilities = new Set()
  let requests = new WeakMap()
  function clear(sessionID) {
    const discard = (record) => { record.expected.length = 0; record.attempts.length = 0; record.config = "" }
    if (sessionID === undefined) {
      for (const record of records.values()) discard(record)
      records.clear()
      requests = new WeakMap()
    } else {
      const record = records.get(sessionID)
      if (record) discard(record)
      records.delete(sessionID)
    }
  }
  function assembly(sessionID, model, value, config) {
    if (!active() || !config.enabled || config.diagnostics?.transport !== true) { clear(sessionID); return }
    if (!records.has(sessionID) && records.size >= 100) clear(records.keys().next().value)
    clear(sessionID)
    records.set(sessionID, { id: randomUUID(), at: clock(), model: modelKey(model), config: JSON.stringify(config),
      expected: [...value.sections, ...(value.tailSections ?? [])].map((part) => part.text), assemblySha256: value.sha256, attempts: [] })
  }
  async function eligible(event) {
    if (!active() || event.kind !== "primary") return null
    let config
    try { config = await state.read() } catch { clear(event.sessionID); return null }
    if (!active() || !config.enabled || config.diagnostics?.transport !== true) { clear(event.sessionID); return null }
    const record = records.get(event.sessionID)
    if (!record || record.model !== modelKey(event.model)) return null
    if (clock() - record.at > maxAge) { clear(event.sessionID); return null }
    if (JSON.stringify(config) !== record.config) return null
    try { if (!await isTarget(event.model, registry, config.modelPolicy)) return null } catch { return null }
    if (!current(event, record)) return null
    // A legacy alias lookup can yield while off, config edits, or replacement
    // assemblies happen. Recheck before any request/frame getter is touched.
    try { config = await state.read() } catch { clear(event.sessionID); return null }
    if (!current(event, record)) return null
    if (!config.enabled || config.diagnostics?.transport !== true || clock() - record.at > maxAge) { clear(event.sessionID); return null }
    if (JSON.stringify(config) !== record.config) return null
    return record
  }
  const current = (event, record) => active() && records.get(event.sessionID) === record
  function append(record, value) {
    if (record.attempts.length >= 8) record.attempts.shift()
    record.attempts.push(value)
  }
  async function request(event) {
    try {
      const record = await eligible(event)
      if (!record || !current(event, record)) return
      const parsed = await requestBody(event.request)
      // Recheck after asynchronous clone reading; off/unload wins over inspection.
      if (await eligible(event) !== record || !current(event, record)) return
      const value = { transport: "http", at: clock(), ...(parsed.body ? instructionSummary(parsed.body, record.expected) : parsed), responseObserved: false }
      append(record, value)
      requests.set(event.request, { record, value })
    } catch { /* Diagnostics must never change dispatch or retry behavior. */ }
  }
  async function response(event) {
    try {
      const record = await eligible(event)
      if (!record || !current(event, record)) return
      const pending = requests.get(event.request)
      if (!record || pending?.record !== record || !current(event, record)) return
      pending.value.responseObserved = true
      pending.value.httpStatus = event.response.status
      // HTTP status is not a model-compliance or safety-filter verdict. No body,
      // headers, endpoint, account, or request ID is read or retained.
    } catch { /* Native response remains untouched. */ }
  }
  async function websocket(event) {
    try {
      const record = await eligible(event)
      if (!record || !current(event, record) || typeof event.frame !== "string") return
      let value
      if (Buffer.byteLength(event.frame) > maxBytes) value = { state: "unknown", reason: "body_limit" }
      else {
        try { value = instructionSummary(JSON.parse(event.frame), record.expected) }
        catch { value = { state: "unknown", reason: "invalid_json" } }
      }
      if (await eligible(event) !== record || !current(event, record)) return
      append(record, { transport: "websocket", at: clock(), ...value, responseObserved: false })
    } catch { /* Never replace a WebSocket frame. */ }
  }
  return {
    assembly, request, response, websocket,
    capability: (name) => capabilities.add(name),
    clear,
    snapshot(sessionID) {
      const record = records.get(sessionID)
      if (record && clock() - record.at > maxAge) clear(sessionID)
      const latest = records.get(sessionID)
      return { scope: "native-transport-observation-only", hooks: [...capabilities].sort(), bodyLimitBytes: maxBytes,
        trace: latest ? { id: latest.id, assembledAt: latest.at, assemblySha256: latest.assemblySha256,
          attempts: latest.attempts.map((item) => structuredClone(item)) } : null }
    },
  }
}
