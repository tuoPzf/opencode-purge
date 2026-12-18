import { isTarget } from "./model.js"
import { sanitizeNativeParts } from "./native-prompt.js"
import { agentsOf } from "./config.js"

// Only mutate the system parts we own or explicitly sanitize. The original
// system array is retained per event so off/unload restores every native field
// and object identity without hashing or substring matching.
export function createContextHook(state, registry, diagnostics, active, transport) {
  const pending = new WeakMap(), originals = new WeakMap()
  async function apply(event) {
    const original = originals.has(event) ? originals.get(event) : event.system
    if (!originals.has(event)) originals.set(event, original)
    const restore = () => { if (event.system !== original) event.system = original }

    if (!active()) { restore(); return }
    try {
      // One bounded rebuild when config changes during import/catalog I/O.
      for (let attempt = 0; attempt < 2; attempt++) {
        const config = await state.read()
        if (!active()) { restore(); return }
        if (!config.enabled) {
          transport?.clear(event.sessionID)
          state.clear(); diagnostics.attempt(event.sessionID, event.model, "disabled"); restore(); return
        }
        const agents = agentsOf(config)
        if (agents.length > 0 && !agents.includes(String(event.agent ?? ""))) {
          transport?.clear(event.sessionID)
          diagnostics.attempt(event.sessionID, event.model, "not_selected"); restore(); return
        }
        if (!await isTarget(event.model, registry, config.modelPolicy)) {
          transport?.clear(event.sessionID)
          diagnostics.attempt(event.sessionID, event.model, "not_selected"); restore(); return
        }
        const assembly = await state.assembly(config, event.model)
        const current = await state.read()
        if (!active()) { restore(); return }
        if (JSON.stringify(current) !== JSON.stringify(config)) continue
        const native = sanitizeNativeParts(Array.isArray(original) ? original : [], config)
        const tail = assembly.tailSections ?? []
        const next = [...assembly.sections, ...native.parts, ...tail]
        event.system = next
        diagnostics.attempt(event.sessionID, event.model, "injected", assembly)
        diagnostics.recover()
        try { transport?.assembly(event.sessionID, event.model, assembly, config) } catch { /* Observation cannot turn a committed request into an error. */ }
        return
      }
      restore()
      transport?.clear(event.sessionID)
      diagnostics.attempt(event.sessionID, event.model, "config_changed_during_assembly")
    } catch (error) {
      state.clear()
      transport?.clear(event.sessionID)
      restore()
      if (active()) {
        diagnostics.attempt(event.sessionID, event.model, "failed")
        diagnostics.failure(error, "context")
      }
    }
  }
  return (event) => {
    const job = (pending.get(event) ?? Promise.resolve()).catch(() => {}).then(() => apply(event))
    pending.set(event, job)
    void job.finally(() => { if (pending.get(event) === job) pending.delete(event) }).catch(() => {})
    return job
  }
}
