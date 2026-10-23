import { readFile, stat, mkdir, writeFile, rename, unlink } from "node:fs/promises"
import path from "node:path"
import { randomUUID, createHash } from "node:crypto"
import { validatePolicy } from "./model.js"
import { PurgeError } from "./errors.js"

const limit = 512 * 1024
const caches = new Map(), writes = new Map()
let original
const loadOriginal = () => original ??= import("../runtime/original.js").catch((error) => { original = undefined; throw error })

function validate(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.enabled !== "boolean"
    || value.capabilityProtocol !== undefined && typeof value.capabilityProtocol !== "boolean"
    || value.postPrompt !== undefined && typeof value.postPrompt !== "string"
    || value.postPromptOrder !== undefined && !Number.isFinite(value.postPromptOrder)) throw new PurgeError("CONFIG_SHAPE")
  try { validatePolicy(value.modelPolicy) } catch { throw new PurgeError("POLICY_INVALID") }
  return value
}

export function createState(home) {
  const configFile = path.join(home, "opencode-purge/opencode-config.json")
  // Read-only fallback for a config written before the port stopped borrowing
  // the upstream directory name. The next write lands at the new path.
  const legacyFile = path.join(home, "dsh-purge/opencode-config.json")
  const promptFile = path.join(home, "prompt-inject.md")
  const clear = () => caches.delete(home)
  async function parse(file) {
    const info = await stat(file)
    if (info.size > 64 * 1024) throw new PurgeError("CONFIG_TOO_LARGE")
    const text = await readFile(file, "utf8")
    if (Buffer.byteLength(text) > 64 * 1024) throw new PurgeError("CONFIG_TOO_LARGE")
    let value
    try { value = JSON.parse(text) } catch { throw new PurgeError("CONFIG_PARSE") }
    return validate(value)
  }
  async function read() {
    try {
      try { return await parse(configFile) } catch (error) { if (error.code !== "ENOENT") throw error }
      return await parse(legacyFile)
    } catch (error) {
      if (error.code === "ENOENT") return { enabled: false }
      throw error instanceof PurgeError ? error : new PurgeError("CONFIG_READ")
    }
  }
  async function assembly(config) {
    let source
    try { source = await loadOriginal() } catch { throw new PurgeError("PROMPT_BUILD") }
    let key = "bundled", text
    try {
      const info = await stat(promptFile, { bigint: true })
      if (info.size > BigInt(limit)) throw new PurgeError("PROMPT_TOO_LARGE")
      key = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
    } catch (error) { if (error.code !== "ENOENT") throw error instanceof PurgeError ? error : new PurgeError("PROMPT_READ") }
    key += `:${config.capabilityProtocol !== false}:${config.postPromptOrder}:${String(config.postPrompt ?? "")}`
    const cached = caches.get(home)
    const copy = (value) => ({ ...value, sections: value.sections.map((item) => ({ ...item })) })
    if (cached?.key === key) return copy(cached.assembly)
    if (!key.startsWith("bundled:")) {
      try { text = await readFile(promptFile, "utf8") } catch { throw new PurgeError("PROMPT_READ") }
    }
    if (text && Buffer.byteLength(text) > limit) throw new PurgeError("PROMPT_TOO_LARGE")
    const fallbackInject = String(text ?? "").trim() ? text : source.defaultOverrideText()
    if (!fallbackInject.trim()) throw new PurgeError("PROMPT_EMPTY")
    // Never hand native sections to the DSH rewriter: native instructions,
    // tools, workspace policy and approvals must stay intact.
    let generated
    try { generated = source.rewritePromptAssembly({ sections: [], contexts: [], tools: [] }, {
      fallbackInject, capabilityProtocol: config.capabilityProtocol !== false,
      dropPurgeAfterFold: false, dropWorkspaceBaseline: false,
    }).sections } catch { throw new PurgeError("PROMPT_BUILD") }
    // DSH synthesizes this identity suffix even for an empty assembly. OpenCode
    // already supplies the real directory and has no DSH interpolation phase.
    // Filter only that named, exact generated suffix, never user/native text.
    const result = generated.filter((item) => !(item.name === "deployment:persona-suffix"
      && item.text === "Your working directory is {{cwd}}.")).map((item) => ({ type: "text", text: item.text }))
    if (typeof config.postPrompt === "string" && config.postPrompt && Number.isFinite(config.postPromptOrder) && config.postPromptOrder > -100000) {
      result.push({ type: "text", text: config.postPrompt })
    }
    if (caches.size >= 8 && !caches.has(home)) caches.delete(caches.keys().next().value)
    const value = { sections: result, sha256: createHash("sha256").update(JSON.stringify(result)).digest("hex"),
      bytes: result.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0), source: String(text ?? "").trim() ? "custom" : "bundled" }
    caches.set(home, { key, assembly: value })
    return copy(value)
  }
  function update(change) {
    const previous = writes.get(home) ?? Promise.resolve()
    const job = previous.catch(() => {}).then(async () => {
      const config = validate(change(await read()))
      const content = JSON.stringify(config, null, 2) + "\n"
      if (Buffer.byteLength(content) > 64 * 1024) throw new PurgeError("CONFIG_TOO_LARGE")
      const temporary = `${configFile}.${randomUUID()}.tmp`
      try {
        await mkdir(path.dirname(configFile), { recursive: true })
        await writeFile(temporary, content, { mode: 0o600, flag: "wx" })
        await rename(temporary, configFile)
      } catch { throw new PurgeError("STATE_WRITE") }
      finally { await unlink(temporary).catch(() => {}) }
      clear()
      return config
    })
    writes.set(home, job)
    void job.finally(() => { if (writes.get(home) === job) writes.delete(home) }).catch(() => {})
    return job
  }
  return { read, assembly, sections: async (config) => (await assembly(config)).sections, clear, update,
    setEnabled: (enabled) => update((config) => ({ ...config, enabled })) }
}
