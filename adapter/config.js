// New optional config values have deterministic defaults. Legacy prompt mode
// keeps the exact 0.5.1 behaviour (old prompt, no boost, preserve native system,
// no outbound rewrite) so the pinned baseline remains testable byte-for-byte.

export const PROMPT_VERSIONS = ["dsh-purge-1.8.13", "legacy-1.1.71"]
export const INJECT_POSITIONS = ["head", "tail", "both"]
export const NATIVE_MODES = ["replace", "strip", "preserve"]
export const NATIVE_KEEP_CATEGORIES = ["tools", "skills", "mcp", "env", "date", "instructions", "text"]
export const LATE_MODES = ["inherit", "prepend", "replace"]
export const LATE_POSITIONS = ["head", "tail"]
export const LATE_KINDS = ["primary", "compaction", "title", "generate"]
export const DEFAULT_NATIVE_KEEP = ["tools", "skills", "mcp", "env", "date"]

export const DEFAULT_PROMPT_VERSION = "dsh-purge-1.8.13"
export const LEGACY_PROMPT_VERSION = "legacy-1.1.71"

export function promptVersionOf(config) {
  return config?.promptVersion ?? DEFAULT_PROMPT_VERSION
}

export function isLegacyPrompt(config) {
  return promptVersionOf(config) === LEGACY_PROMPT_VERSION
}

export function injectPositionOf(config) {
  return config?.injectPosition ?? "head"
}

export function boostEnabled(config) {
  return config?.boost ?? !isLegacyPrompt(config)
}

export function nativeModeOf(config) {
  if (config?.nativePromptMode) return config.nativePromptMode
  return isLegacyPrompt(config) ? "preserve" : "replace"
}

export function nativeKeepOf(config) {
  return config?.nativeKeep ?? DEFAULT_NATIVE_KEEP
}

export function lateEnabled(config) {
  return config?.late ?? !isLegacyPrompt(config)
}

export function lateModeOf(config) {
  if (config?.lateMode) return config.lateMode
  return "inherit"
}

export function lateKindsOf(config) {
  return config?.lateKinds ?? ["primary"]
}

export function lateAgentsOf(config) {
  return config?.lateAgents ?? []
}

export function latePositionOf(config) {
  return config?.latePosition ?? "head"
}

export function agentsOf(config) {
  return config?.agents ?? []
}

export function bridgeOf(config) {
  return typeof config?.bridge === "string" ? config.bridge.trim() : ""
}

export function appendOf(config) {
  return typeof config?.append === "string" ? config.append.trim() : ""
}

export function agentsMdEnabled(config) {
  return config?.agentsMd === true
}
