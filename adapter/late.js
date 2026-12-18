// Outbound-request rewrite layer. Context hooks can be overwritten by plugins
// loaded after this one; http.request sees the final JSON body, so this layer
// enforces the same assembly after every context hook has run. It is strictly
// fail-open: parse/rewrite errors leave the native request untouched.
import { isTarget } from "./model.js"
import { classifyPart, effectiveNativeKeep, purgeNativeText, sanitizeInstructionsPart } from "./native-prompt.js"
import { agentsMdEnabled, agentsOf, nativeModeOf, lateAgentsOf, lateEnabled, lateKindsOf, lateModeOf, latePositionOf } from "./config.js"
import { PurgeError } from "./errors.js"

const maxBodyBytes = 4 * 1024 * 1024
const bodyTimeoutMs = 250

function addContentSlot(slots, container, part, index, target) {
  if (typeof part?.text === "string") {
    slots.push({ path: [...target.path, index, "text"], part, get: () => part.text, set: (value) => { part.text = value } })
  } else if (typeof part === "string") {
    slots.push({ path: [...target.path, index], get: () => container[index], set: (value) => { container[index] = value } })
  }
}

export function systemSlots(body) {
  const slots = []
  if (!body || typeof body !== "object" || Array.isArray(body)) return slots
  if (typeof body.instructions === "string") {
    slots.push({ path: ["instructions"], get: () => body.instructions, set: (value) => { body.instructions = value } })
  } else if (Array.isArray(body.instructions)) {
    body.instructions.forEach((part, index) => addContentSlot(slots, body.instructions, part, index, { path: ["instructions"] }))
  }
  if (typeof body.system === "string") {
    slots.push({ path: ["system"], get: () => body.system, set: (value) => { body.system = value } })
  } else if (Array.isArray(body.system)) {
    body.system.forEach((part, index) => addContentSlot(slots, body.system, part, index, { path: ["system"] }))
  }
  for (const field of ["input", "messages"]) {
    if (!Array.isArray(body[field])) continue
    body[field].forEach((message, index) => {
      if (!message || !["system", "developer"].includes(message.role)) return
      if (typeof message.content === "string") {
        slots.push({ path: [field, index, "content"], get: () => message.content, set: (value) => { message.content = value } })
      } else if (Array.isArray(message.content)) {
        message.content.forEach((part, partIndex) => addContentSlot(slots, message.content, part, partIndex, { path: [field, index, "content"] }))
      }
    })
  }
  return slots.filter((slot) => typeof slot.get() === "string" && slot.get().trim().length > 0)
}

function classifySlot(slot, text) {
  return slot.part && typeof slot.part === "object" ? classifyPart({ ...slot.part, text }) : classifyPart(text)
}

function normalizeContentFields(body) {
  for (const field of ["input", "messages"]) {
    if (!Array.isArray(body[field])) continue
    body[field] = body[field].filter((message) => {
      if (!message || !["system", "developer"].includes(message.role)) return true
      if (typeof message.content === "string") return message.content.trim().length > 0
      if (Array.isArray(message.content)) return message.content.some((part) => typeof part === "string" ? part.trim() : String(part?.text ?? "").trim())
      return true
    })
  }
  if (Array.isArray(body.system)) {
    const kept = body.system.filter((part) => (typeof part === "string" ? part.trim() : String(part?.text ?? "").trim()).length > 0)
    if (!kept.length) delete body.system
    else body.system = kept
  }
}

function normalized(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim()
}

function markerOf(text) {
  return normalized(text).slice(0, 200)
}

function containsMarkers(text, markers) {
  if (!markers.length) return false
  const value = normalized(text)
  return markers.some((marker) => marker && value.includes(marker))
}

function removeInjected(text, injected, markers) {
  let value = String(text ?? "")
  let removed = false
  for (const part of injected) {
    if (!value.includes(part)) continue
    value = value.split(part).join("")
    removed = true
  }
  if (removed) return value.trim()
  // A provider or plugin may reflow whitespace; treat a slot containing our
  // normalized marker as a previous copy of our injection instead of a native
  // block, so the canonical copy is reinserted once.
  return containsMarkers(value, markers) ? "" : value
}

// Pure body transformation, exported for deterministic tests.
export function applyLateBody(body, assembly, config) {
  const slots = systemSlots(body)
  if (!slots.length) return { changed: false }
  const head = assembly.sections.map((part) => part.text).filter(Boolean)
  const tail = (assembly.tailSections ?? []).map((part) => part.text).filter(Boolean)
  const headText = head.join("\n\n"), tailText = tail.join("\n\n")
  if (!headText && !tailText) return { changed: false }

  const configured = lateModeOf(config)
  const mode = configured === "inherit" ? nativeModeOf(config) : configured
  const keep = effectiveNativeKeep(config)
  const latePosition = latePositionOf(config)
  const headMarkers = head.map(markerOf).filter(Boolean)
  const tailMarkers = tail.map(markerOf).filter(Boolean)
  const markers = [...headMarkers, ...tailMarkers]

  if (mode === "prepend" || mode === "preserve") {
    const first = slots[0], last = slots[slots.length - 1]
    let changed = false
    if (headText && !containsMarkers(first.get(), headMarkers) && !containsMarkers(last.get(), headMarkers)) {
      const target = latePosition === "tail" ? last : first
      target.set(latePosition === "tail" ? `${target.get()}\n\n${headText}`.trim() : `${headText}\n\n${target.get()}`.trim())
      changed = true
    }
    if (tailText && !containsMarkers(last.get(), tailMarkers)) {
      last.set(`${last.get()}\n\n${tailText}`.trim())
      changed = true
    }
    return { changed }
  }

  // replace / strip: remove any previous copies of our own sections, sanitize
  // the remaining slots according to the native policy, then reinsert one
  // canonical head/kept/tail sequence. This repairs both missing injection and
  // a later plugin that prepended conflicting text around an existing prompt.
  const injected = [...head, ...tail]
  const before = slots.map((slot) => slot.get())
  // Keep surviving native parts in their original slots so their metadata and
  // cache hints stay attached. Empty slots are reused for head/tail.
  const planned = slots.map((slot) => {
    const leftover = removeInjected(slot.get(), injected, markers)
    if (!leftover) return ""
    const kind = classifySlot(slot, leftover)
    if (mode === "replace") {
      if (!keep.has(kind)) return ""
      return kind === "instructions" && agentsMdEnabled(config) ? sanitizeInstructionsPart(leftover) : leftover
    }
    if (kind === "instructions") return agentsMdEnabled(config) ? sanitizeInstructionsPart(leftover) : ""
    return kind === "text" ? purgeNativeText(leftover) : leftover
  })
  const firstKept = planned.findIndex((text) => text.trim())
  const lastKept = planned.findLastIndex((text) => text.trim())
  let headIndex = -1
  if (headText) {
    if (latePosition === "tail") {
      const emptyAfter = (() => {
        for (let i = planned.length - 1; i > lastKept; i--) if (!planned[i].trim()) return i
        return -1
      })()
      if (emptyAfter >= 0) { planned[emptyAfter] = headText; headIndex = emptyAfter }
      else if (lastKept >= 0) { planned[lastKept] = `${planned[lastKept]}\n\n${headText}`; headIndex = lastKept }
      else { planned[planned.length - 1] = headText; headIndex = planned.length - 1 }
    } else {
      const emptyBefore = planned.findIndex((text, index) => index < (firstKept < 0 ? planned.length : firstKept) && !text.trim())
      if (emptyBefore >= 0) { planned[emptyBefore] = headText; headIndex = emptyBefore }
      else if (firstKept >= 0) { planned[firstKept] = `${headText}\n\n${planned[firstKept]}`; headIndex = firstKept }
      else { planned[0] = headText; headIndex = 0 }
    }
  }
  if (tailText) {
    const lastNonempty = planned.findLastIndex((text) => text.trim())
    let emptyAfter = -1
    for (let i = planned.length - 1; i > lastNonempty; i--) if (!planned[i].trim()) { emptyAfter = i; break }
    if (emptyAfter >= 0) planned[emptyAfter] = tailText
    else if (lastNonempty >= 0) planned[lastNonempty] = `${planned[lastNonempty]}\n\n${tailText}`
    else if (headIndex >= 0) planned[headIndex] = `${planned[headIndex]}\n\n${tailText}`
    else planned[planned.length - 1] = tailText
  }
  if (planned.every((text, index) => text === before[index])) return { changed: false }
  slots.forEach((slot, index) => slot.set(planned[index]))
  normalizeContentFields(body)
  return { changed: true }
}

export function rewriteRequestBody(body, assembly, config) {
  const result = applyLateBody(body, assembly, config)
  return result.changed ? result : null
}

async function readJsonBody(request) {
  const length = Number(request.headers.get("content-length"))
  if (Number.isFinite(length) && length > maxBodyBytes) return null
  const reader = request.clone().body?.getReader()
  if (!reader) return null
  let timer
  try {
    const read = async () => {
      let bytes = 0
      const chunks = []
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > maxBodyBytes) return null
        chunks.push(value)
      }
      try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) } catch { return null }
    }
    return await Promise.race([read(), new Promise((resolve) => { timer = setTimeout(() => resolve(null), bodyTimeoutMs) })])
  } finally {
    clearTimeout(timer)
    void reader.cancel().catch(() => {})
  }
}

export async function rewriteRequest(request, assembly, config) {
  if (!request || typeof request.headers?.get !== "function") return null
  const contentType = request.headers.get("content-type") ?? ""
  if (!contentType.toLowerCase().includes("application/json")) return null
  const body = await readJsonBody(request)
  if (!body) return null
  const report = rewriteRequestBody(body, assembly, config)
  if (!report) return null
  const headers = new Headers(request.headers)
  headers.delete("content-length")
  headers.delete("content-encoding")
  const next = new Request(request.url, {
    method: request.method, headers, body: JSON.stringify(body), duplex: "half",
    signal: request.signal, redirect: request.redirect,
  })
  return { request: next, report }
}

export function createLateRewrite(state, registry, diagnostics, active) {
  return async function lateRewrite(event) {
    try {
      if (!event?.request || !active()) return false
      let config
      try { config = await state.read() } catch { return false }
      if (!active() || !config.enabled || !lateEnabled(config)) return false
      if (!lateKindsOf(config).includes(event.kind)) return false
      const agents = agentsOf(config)
      if (agents.length > 0 && !agents.includes(String(event.agent ?? ""))) return false
      const lateAgents = lateAgentsOf(config)
      if (lateAgents.length > 0 && !lateAgents.includes(String(event.agent ?? ""))) return false
      if (!event.model) return false
      try { if (!await isTarget(event.model, registry, config.modelPolicy)) return false } catch { return false }
      if (!active()) return false
      const assembly = await state.assembly(config, event.model)
      if (!active()) return false
      const out = await rewriteRequest(event.request, assembly, config)
      if (!out) return false
      event.request = out.request
      return true
    } catch (error) {
      if (active()) diagnostics?.failure(error instanceof PurgeError ? error : new PurgeError("LATE_REWRITE"), "late")
      return false
    }
  }
}
