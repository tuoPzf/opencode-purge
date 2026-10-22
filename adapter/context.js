import { isTarget } from "./model.js"

// Only track objects owned by this instance. Never remove text by substring or
// hash: another plugin or the owner may legitimately use the same content.
export function createContextHook(state, registry, diagnostics, active) {
  const owned = new WeakSet(), pending = new WeakMap()
  async function apply(event) {
    if (event.system.some((part) => owned.has(part))) event.system = event.system.filter((part) => !owned.has(part))
    if (!active()) return
    try {
      // One bounded rebuild when config changes during import/catalog I/O.
      for (let attempt = 0; attempt < 2; attempt++) {
        const config = await state.read()
        if (!active()) return
        if (!config.enabled) {
          state.clear(); diagnostics.attempt(event.sessionID, event.model, "disabled"); return
        }
        if (!await isTarget(event.model, registry, config.modelPolicy)) {
          diagnostics.attempt(event.sessionID, event.model, "not_selected"); return
        }
        const assembly = await state.assembly(config)
        const current = await state.read()
        if (!active()) return
        if (JSON.stringify(current) !== JSON.stringify(config)) continue
        // Commit once, only after all fallible preparation. The incoming array
        // remains untouched; messages/tools/options are never handed upstream.
        const next = [...assembly.sections, ...event.system]
        for (const part of assembly.sections) owned.add(part)
        event.system = next
        diagnostics.attempt(event.sessionID, event.model, "injected", assembly)
        diagnostics.recover()
        return
      }
      diagnostics.attempt(event.sessionID, event.model, "config_changed_during_assembly")
    } catch (error) {
      state.clear()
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
