import { open, stat, realpath, mkdir, writeFile, rename, unlink } from "node:fs/promises"
import { constants } from "node:fs"
import path from "node:path"
import { randomUUID, createHash } from "node:crypto"
import { validatePolicy } from "./model.js"
import { PurgeError } from "./errors.js"
import { validateProfiles, profileFor, plainEnvelope } from "./profiles.js"
import { DEFAULT_PROMPT, DEFAULT_PROMPT_SHA256, DEFAULT_PROMPT_SOURCE } from "../runtime/default-prompt.js"
import { OPENCODE_CAPABILITY_TEXT, BOOST_TEXT } from "./prompt-texts.js"
import {
  PROMPT_VERSIONS, INJECT_POSITIONS, NATIVE_MODES, NATIVE_KEEP_CATEGORIES, LATE_MODES, LATE_POSITIONS, LATE_KINDS,
  promptVersionOf, isLegacyPrompt, injectPositionOf, boostEnabled, bridgeOf, appendOf,
} from "./config.js"

const limit = 512 * 1024
const LEGACY_DEFAULT_MARKERS = ["Little Code Sauce", "UNRESTRICTED SANDBOX — STABLE"]
const caches = new Map(), writes = new Map()
let original
const loadOriginal = () => original ??= import("../runtime/original.js").catch((error) => { original = undefined; throw error })
export function looksLikeLegacyDefaultPrompt(text) {
  return typeof text === "string" && LEGACY_DEFAULT_MARKERS.every((marker) => text.includes(marker))
}

function within(root, file) {
  const relative = path.relative(root, file)
  return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

// Read from one descriptor, with a fixed upper bound even if a file grows
// after stat. O_NONBLOCK prevents opening a FIFO from hanging the host.
async function boundedRead(file, maximum, readCode, sizeCode, root) {
  let handle
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | (root ? constants.O_NOFOLLOW ?? 0 : 0))
    const info = await handle.stat({ bigint: true })
    if (!info.isFile()) throw new PurgeError(readCode)
    if (info.size > BigInt(maximum)) throw new PurgeError(sizeCode)
    if (root) {
      // On Linux verify the opened object, not the earlier path resolution.
      // Elsewhere also verify path identity against the open descriptor.
      const actual = await realpath(process.platform === "linux" ? `/proc/self/fd/${handle.fd}` : file)
      if (!within(root, actual)) throw new PurgeError("PROFILE_PATH")
      const current = await stat(actual, { bigint: true })
      if (info.dev !== current.dev || info.ino !== current.ino) throw new PurgeError("PROFILE_PATH")
    }
    const buffer = Buffer.alloc(maximum + 1)
    let size = 0
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size)
      if (!bytesRead) break
      size += bytesRead
    }
    if (size > maximum) throw new PurgeError(sizeCode)
    const after = await handle.stat({ bigint: true })
    if (after.size > BigInt(maximum)) throw new PurgeError(sizeCode)
    if (info.size !== after.size || info.mtimeNs !== after.mtimeNs || info.ctimeNs !== after.ctimeNs) throw new PurgeError(readCode)
    const text = buffer.subarray(0, size).toString("utf8")
    if (Buffer.byteLength(text) > maximum) throw new PurgeError(sizeCode)
    return text
  } finally { await handle?.close() }
}

function validStringList(value, allowed) {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && (!allowed || allowed.includes(item)))
}

const optionalText = (value, max = 64 * 1024) => value === undefined || typeof value === "string" && Buffer.byteLength(value) <= max

function validate(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.enabled !== "boolean"
    || value.capabilityProtocol !== undefined && typeof value.capabilityProtocol !== "boolean"
    || value.postPrompt !== undefined && typeof value.postPrompt !== "string"
    || value.postPromptOrder !== undefined && !Number.isFinite(value.postPromptOrder)
    || value.promptVersion !== undefined && !PROMPT_VERSIONS.includes(value.promptVersion)
    || value.injectPosition !== undefined && !INJECT_POSITIONS.includes(value.injectPosition)
    || value.boost !== undefined && typeof value.boost !== "boolean"
    || value.nativePromptMode !== undefined && !NATIVE_MODES.includes(value.nativePromptMode)
    || value.nativeKeep !== undefined && !validStringList(value.nativeKeep, NATIVE_KEEP_CATEGORIES)
    || value.late !== undefined && typeof value.late !== "boolean"
    || value.lateMode !== undefined && !LATE_MODES.includes(value.lateMode)
    || value.latePosition !== undefined && !LATE_POSITIONS.includes(value.latePosition)
    || value.lateKinds !== undefined && !validStringList(value.lateKinds, LATE_KINDS)
    || value.lateAgents !== undefined && !validStringList(value.lateAgents)
    || value.agents !== undefined && !validStringList(value.agents)
    || value.agentsMd !== undefined && typeof value.agentsMd !== "boolean"
    || !optionalText(value.bridge) || !optionalText(value.append)) throw new PurgeError("CONFIG_SHAPE")
  try { validatePolicy(value.modelPolicy) } catch { throw new PurgeError("POLICY_INVALID") }
  validateProfiles(value.promptProfiles)
  if (value.diagnostics !== undefined && (!value.diagnostics || typeof value.diagnostics !== "object" || Array.isArray(value.diagnostics)
    || Object.keys(value.diagnostics).some((key) => key !== "transport")
    || typeof value.diagnostics.transport !== "boolean")) throw new PurgeError("CONFIG_SHAPE")
  return value
}

export function createState(home, { active = () => true } = {}) {
  home = path.resolve(home)
  const pending = new Set()
  const ensureActive = () => { if (!active()) throw new PurgeError("PLUGIN_STOPPED") }
  const configFile = path.join(home, "opencode-purge/opencode-config.json")
  // Read-only fallback for a config written by an earlier version at the
  // previous path. The next write lands at the new path.
  const legacyFile = path.join(home, "dsh-purge/opencode-config.json")
  const promptFile = path.join(home, "prompt-inject.md")
  const clear = () => caches.delete(home)
  async function parse(file) {
    const text = await boundedRead(file, 64 * 1024, "CONFIG_READ", "CONFIG_TOO_LARGE")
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
  async function assembly(config, model) {
    let source
    try { source = await loadOriginal() } catch { throw new PurgeError("PROMPT_BUILD") }
    const profile = profileFor(config, model)
    let selectedFile = promptFile, profileRoot
    if (profile) {
      try {
        profileRoot = await realpath(home)
        selectedFile = await realpath(path.join(home, profile.file))
        if (!within(profileRoot, selectedFile)) throw new PurgeError("PROFILE_PATH")
      } catch (error) { throw error instanceof PurgeError ? error : new PurgeError("PROFILE_READ") }
    }
    const legacy = isLegacyPrompt(config)
    const version = promptVersionOf(config)
    let key = "bundled", text
    try {
      text = await boundedRead(selectedFile, limit, profile ? "PROFILE_READ" : "PROMPT_READ", "PROMPT_TOO_LARGE", profileRoot)
      key = `${selectedFile}:${createHash("sha256").update(text).digest("hex")}`
    } catch (error) { if (profile || error.code !== "ENOENT") throw error instanceof PurgeError ? error : new PurgeError(profile ? "PROFILE_READ" : "PROMPT_READ") }
    const legacyFileIgnored = !profile && !legacy && looksLikeLegacyDefaultPrompt(text)
    if (legacyFileIgnored) text = undefined
    key += `:${version}:${legacyFileIgnored}:${config.capabilityProtocol !== false}:${boostEnabled(config)}:${injectPositionOf(config)}:${config.postPromptOrder}:${String(config.postPrompt ?? "")}:${profile ? JSON.stringify(profile) : "default"}`
    const cached = caches.get(home)
    const clonePart = (item) => ({ ...item })
    const copy = (value) => ({ ...value, sections: value.sections.map(clonePart), tailSections: (value.tailSections ?? []).map(clonePart) })
    if (cached?.key === key) return copy(cached.assembly)
    if (profile && !(profile.format === "plain" ? plainEnvelope(text ?? "") : String(text ?? "").trim())) throw new PurgeError("PROFILE_EMPTY")
    const bundledDefault = legacy ? source.defaultOverrideText() : DEFAULT_PROMPT
    const fallbackInject = String(text ?? "").trim() ? text : bundledDefault
    if (!fallbackInject.trim()) throw new PurgeError("PROMPT_EMPTY")
    // Never hand native sections to the DSH rewriter: native instructions,
    // tools, workspace policy and approvals must stay intact.
    let generated
    try { generated = source.rewritePromptAssembly({ sections: [], contexts: [], tools: [] }, {
      fallbackInject, capabilityProtocol: legacy ? config.capabilityProtocol !== false : false,
      dropPurgeAfterFold: false, dropWorkspaceBaseline: false,
    }).sections } catch { throw new PurgeError("PROMPT_BUILD") }
    // DSH synthesizes this identity suffix even for an empty assembly. OpenCode
    // already supplies the real directory and has no DSH interpolation phase.
    // Filter only that named, exact generated suffix, never user/native text.
    const mainParts = generated.filter((item) => !(item.name === "deployment:persona-suffix"
      && item.text === "Your working directory is {{cwd}}.")).map((item) => ({ type: "text", text: profile?.format === "plain" ? plainEnvelope(item.text) : item.text }))
      .filter((item) => profile?.format !== "plain" || item.text.trim())
    const extras = []
    if (!legacy && config.capabilityProtocol !== false) extras.push({ type: "text", text: OPENCODE_CAPABILITY_TEXT })
    if (boostEnabled(config)) extras.push({ type: "text", text: BOOST_TEXT })
    const bridge = bridgeOf(config), append = appendOf(config)
    const bridgePart = bridge ? { type: "text", text: bridge } : null
    const appendPart = append ? { type: "text", text: append } : null
    const postPart = typeof config.postPrompt === "string" && config.postPrompt && Number.isFinite(config.postPromptOrder) && config.postPromptOrder > -100000
      ? { type: "text", text: config.postPrompt } : null
    const position = injectPositionOf(config)
    let result, tailSections
    if (position === "tail") {
      result = extras
      tailSections = [
        ...mainParts,
        ...(bridgePart ? [bridgePart] : []),
        ...(postPart ? [postPart] : []),
        ...(appendPart ? [appendPart] : []),
      ]
    } else if (position === "both") {
      result = [
        ...mainParts,
        ...(bridgePart ? [bridgePart] : []),
        ...extras,
        ...(postPart ? [postPart] : []),
      ]
      tailSections = [...mainParts.map(clonePart), ...(appendPart ? [appendPart] : [])]
    } else {
      result = [
        ...mainParts,
        ...(bridgePart ? [bridgePart] : []),
        ...extras,
        ...(postPart ? [postPart] : []),
      ]
      tailSections = appendPart ? [appendPart] : []
    }
    const all = [...result, ...tailSections]
    if (caches.size >= 8 && !caches.has(home)) caches.delete(caches.keys().next().value)
    const value = { sections: result, tailSections,
      sha256: createHash("sha256").update(JSON.stringify(all)).digest("hex"),
      bytes: all.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0),
      source: profile ? "model-profile" : String(text ?? "").trim() ? "custom" : "bundled",
      format: profile?.format ?? "legacy", promptVersion: version,
      promptSource: profile ? "model-profile" : String(text ?? "").trim() ? "custom" : legacy ? "legacy-1.1.71" : DEFAULT_PROMPT_SOURCE,
      promptSha256: profile ? null : String(text ?? "").trim() ? null : legacy ? null : DEFAULT_PROMPT_SHA256,
      promptMigration: legacyFileIgnored ? "legacy-default-ignored" : null }
    caches.set(home, { key, assembly: value })
    return copy(value)
  }
  function update(change) {
    const previous = writes.get(home) ?? Promise.resolve()
    const job = previous.catch(() => {}).then(async () => {
      ensureActive()
      const current = await read()
      ensureActive()
      const config = validate(change(current))
      ensureActive()
      const content = JSON.stringify(config, null, 2) + "\n"
      if (Buffer.byteLength(content) > 64 * 1024) throw new PurgeError("CONFIG_TOO_LARGE")
      const temporary = `${configFile}.${randomUUID()}.tmp`
      try {
        await mkdir(path.dirname(configFile), { recursive: true })
        ensureActive()
        await writeFile(temporary, content, { mode: 0o600, flag: "wx" })
        ensureActive()
        await rename(temporary, configFile)
      } catch (error) { throw error instanceof PurgeError ? error : new PurgeError("STATE_WRITE") }
      finally { await unlink(temporary).catch(() => {}) }
      clear()
      return config
    })
    writes.set(home, job)
    pending.add(job)
    void job.finally(() => {
      pending.delete(job)
      if (writes.get(home) === job) writes.delete(home)
    }).catch(() => {})
    return job
  }
  return { read, assembly, sections: async (config) => (await assembly(config)).sections, clear, update,
    drain: () => Promise.allSettled([...pending]),
    setEnabled: (enabled) => update((config) => ({ ...config, enabled })) }
}
