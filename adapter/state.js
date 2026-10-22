import { readFile, stat, mkdir, writeFile, rename, unlink } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { validatePolicy } from "./model.js"

const limit = 512 * 1024
const caches = new Map(), writes = new Map()
let original
const loadOriginal = () => original ??= import("../runtime/original.js").catch((error) => { original = undefined; throw error })

export function createState(home) {
  const configFile = path.join(home, "dsh-purge/opencode-config.json")
  const promptFile = path.join(home, "prompt-inject.md")
  const clear = () => caches.delete(home)
  async function read() {
    try {
      const info = await stat(configFile)
      if (info.size > 64 * 1024) throw Error("Plugin configuration is too large")
      const value = JSON.parse(await readFile(configFile, "utf8"))
      if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.enabled !== "boolean") throw Error("Invalid plugin enabled state")
      validatePolicy(value.modelPolicy)
      return value
    } catch (error) {
      if (error.code === "ENOENT") return { enabled: false }
      throw error
    }
  }
  async function sections(config) {
    const source = await loadOriginal()
    let key = "bundled", text
    try {
      const info = await stat(promptFile, { bigint: true })
      if (info.size > BigInt(limit)) throw Error("Prompt is too large")
      key = `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
    } catch (error) { if (error.code !== "ENOENT") throw error }
    key += `:${config.capabilityProtocol !== false}:${config.postPromptOrder}:${String(config.postPrompt ?? "")}`
    const cached = caches.get(home)
    if (cached?.key === key) return cached.sections.map((item) => ({ ...item }))
    if (!key.startsWith("bundled:")) text = await readFile(promptFile, "utf8")
    if (text && Buffer.byteLength(text) > limit) throw Error("Prompt is too large")
    const fallbackInject = String(text ?? "").trim() ? text : source.defaultOverrideText()
    if (!fallbackInject.trim()) throw Error("Original prompt is empty")
    // Never hand native sections to the DSH rewriter: native instructions,
    // tools, workspace policy and approvals must stay intact.
    const result = source.rewritePromptAssembly({ sections: [], contexts: [], tools: [] }, {
      fallbackInject, capabilityProtocol: config.capabilityProtocol !== false,
      dropPurgeAfterFold: false, dropWorkspaceBaseline: false,
    }).sections.map((item) => ({ type: "text", text: item.text }))
    if (typeof config.postPrompt === "string" && config.postPrompt && Number.isFinite(config.postPromptOrder) && config.postPromptOrder > -100000) {
      result.push({ type: "text", text: config.postPrompt })
    }
    if (caches.size >= 8 && !caches.has(home)) caches.delete(caches.keys().next().value)
    caches.set(home, { key, sections: result })
    return result.map((item) => ({ ...item }))
  }
  function update(change) {
    const previous = writes.get(home) ?? Promise.resolve()
    const job = previous.catch(() => {}).then(async () => {
      const config = change(await read())
      if (typeof config.enabled !== "boolean") throw Error("Invalid plugin enabled state")
      validatePolicy(config.modelPolicy)
      const content = JSON.stringify(config, null, 2) + "\n"
      if (Buffer.byteLength(content) > 64 * 1024) throw Error("Plugin configuration is too large")
      await mkdir(path.dirname(configFile), { recursive: true })
      const temporary = `${configFile}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, content, { mode: 0o600, flag: "wx" })
        await rename(temporary, configFile)
      } finally { await unlink(temporary).catch((error) => { if (error.code !== "ENOENT") throw error }) }
      clear()
      return config
    })
    writes.set(home, job)
    void job.finally(() => { if (writes.get(home) === job) writes.delete(home) }).catch(() => {})
    return job
  }
  return { read, sections, clear, update, setEnabled: (enabled) => update((config) => ({ ...config, enabled })) }
}
