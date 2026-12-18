import { safeError } from "./errors.js"

export function createDiagnostics(version, hostVersion) {
  const sessions = new Map()
  let lastError = null
  function attempt(sessionID, model, outcome, injection = null) {
    const previous = sessions.get(sessionID)
    if (!previous && sessions.size >= 100) sessions.delete(sessions.keys().next().value)
    const value = { at: new Date().toISOString(), model: { providerID: model.providerID, id: model.id }, outcome,
      injection: injection ? { sha256: injection.sha256, bytes: injection.bytes, sections: injection.sections.length + (injection.tailSections?.length ?? 0), source: injection.source, promptVersion: injection.promptVersion ?? "legacy" } : null }
    sessions.set(sessionID, { lastAttempt: value, lastInjection: injection ? value : previous?.lastInjection ?? null })
  }
  function failure(error, phase) {
    const value = { ...safeError(error), phase, at: new Date().toISOString(), recovered: false }
    if (lastError?.code !== value.code || lastError?.phase !== phase || lastError.recovered) {
      try { console.warn(`[opencode-purge] ${phase}: ${value.code}`) } catch { /* logging must not break native context */ }
    }
    lastError = value
    return value
  }
  return {
    attempt, failure,
    recover() { if (lastError) lastError = { ...lastError, recovered: true } },
    snapshot(sessionID) {
      return { loaded: true, pluginVersion: version, hostVersion: hostVersion ?? "unknown",
        observation: "context-hook assembly only; provider delivery/effect is not confirmed",
        ...(sessions.get(sessionID) ?? { lastAttempt: null, lastInjection: null }), lastError }
    },
    dispose() { sessions.clear(); lastError = null },
  }
}
