import path from "node:path"
import { PurgeError } from "./errors.js"
import { modelKey, modelSpec } from "./model.js"

export function validateProfiles(profiles) {
  if (profiles === undefined) return
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles) || Object.keys(profiles).length > 100) throw new PurgeError("PROFILE_INVALID")
  for (const [model, profile] of Object.entries(profiles)) {
    try { modelSpec(model) } catch { throw new PurgeError("PROFILE_INVALID") }
    if (!profile || typeof profile !== "object" || Array.isArray(profile)
      || Object.keys(profile).some((key) => !["file", "format"].includes(key))
      || typeof profile.file !== "string" || !profile.file.trim() || profile.file.length > 1024
      || path.posix.isAbsolute(profile.file) || path.win32.isAbsolute(profile.file)
      || profile.file.includes("\\") || profile.file.includes("\0")
      || profile.file.split("/").some((part) => !part || part === "." || part === "..")
      || ![undefined, "legacy", "plain"].includes(profile.format)) throw new PurgeError("PROFILE_INVALID")
  }
}

export function profileFor(config, model) {
  return model ? config.promptProfiles?.[modelKey(model)] : undefined
}

// Opt-in only. Remove the outer legacy envelope, never matching strings inside
// a prompt body or any native OpenCode instruction. No automatic model guessing.
export function plainEnvelope(text) {
  let value = text.trim()
  const start = /^<\|im_start\|>\s*system\s*:\s*/i
  // Legacy files can omit im_end. An end token without its opening envelope
  // is literal prompt content, not a delimiter owned by this formatter.
  if (start.test(value)) value = value.replace(start, "").replace(/\s*<\|im_end\|>\s*$/, "")
  const project = /^<project_instructions>([\s\S]*)<\/project_instructions>$/i.exec(value.trim())
  if (project) value = project[1]
  return value.trim()
}

const inertFields = ["autoApplyOnStart", "autoUpdateOnStart", "autoRevertOnMissing", "injectOnce", "stripMnemon", "verbose", "autoRetry", "autoContinue", "hooksDenyBypass"]
export function configWarnings(config) {
  const warnings = inertFields.filter((key) => Object.hasOwn(config, key)).map((field) => ({ code: "LEGACY_FIELD_INACTIVE", field }))
  if (config.postPrompt) warnings.push({ code: "POST_PROMPT_ORDER_PLUGIN_LOCAL", field: "postPromptOrder" })
  return warnings
}
