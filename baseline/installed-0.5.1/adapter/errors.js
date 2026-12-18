const reasons = {
  CONFIG_PARSE: "Plugin configuration is not valid JSON.",
  CONFIG_SHAPE: "Plugin configuration has invalid field types.",
  CONFIG_READ: "Plugin configuration cannot be read.",
  CONFIG_TOO_LARGE: "Plugin configuration exceeds 64 KiB.",
  POLICY_INVALID: "Model selection policy is invalid.",
  PROMPT_READ: "Prompt file cannot be read.",
  PROMPT_TOO_LARGE: "Prompt file exceeds 512 KiB.",
  PROMPT_EMPTY: "The bundled original prompt is unavailable.",
  PROMPT_BUILD: "Original prompt assembly failed.",
  MODEL_CATALOG: "The host model catalog is unavailable.",
  CONTEXT_READ: "The host session context is unavailable.",
  STORAGE_WRITE: "The native manual-review budget could not be saved.",
  STATE_WRITE: "Plugin configuration could not be saved.",
  UNKNOWN: "Plugin operation failed; native context was preserved.",
}

export class PurgeError extends Error {
  constructor(code) {
    super(reasons[code] ?? reasons.UNKNOWN)
    this.code = code in reasons ? code : "UNKNOWN"
  }
}

// Never include error.message/cause/stack: provider or JSON parse errors can
// contain credentials, private paths, request bodies, or user-supplied text.
export function safeError(error) {
  const code = error instanceof PurgeError ? error.code : "UNKNOWN"
  return { code, reason: reasons[code] }
}
