import path from "node:path"
import { createState } from "./adapter/state.js"
import { isTarget } from "./adapter/model.js"

// Only adapt request assembly. Original prompt processing is built from the
// pinned upstream source; no host patch, session rewrite or model-facing tool.
export default {
  id: "dsh-purge",
  async setup(ctx) {
    const home = path.resolve(ctx.location.directory, ctx.options.home ?? ".opencode/dsh-purge")
    const state = createState(home)
    const registrations = []
    let stopped = false, warned = false
    try {
      registrations.push(await ctx.session.hook("context", async (event) => {
        if (stopped) return
        try {
          if (!await isTarget(event.model, ctx.model) || stopped) return
          const config = await state.read()
          if (!config.enabled) { state.clear(); return }
          const sections = await state.sections(config)
          // Off/unload can win while the lazy import or disk read is pending.
          if (stopped || !(await state.read()).enabled) { state.clear(); return }
          event.system.unshift(...sections)
          warned = false
        } catch {
          state.clear()
          if (!warned) console.warn("[dsh-purge] Prompt unavailable; leaving native context unchanged.")
          warned = true
        }
      }))
      const commands = new Set((await ctx.command.list()).data.map((item) => item.name))
      const name = commands.has("purge") ? "dsh-purge" : "purge"
      if (commands.has(name)) throw Error("dsh-purge command name is already registered")
      registrations.push(await ctx.command.transform((editor) => editor.add({
        name,
        description: "Flash 提示词：on / off / status（不调用模型）",
        execute: async ({ sessionID, prompt }) => {
          if (stopped) throw Error("dsh-purge unloaded")
          const action = String(prompt.text ?? "status").trim().toLowerCase() || "status"
          const enable = ["on", "apply"].includes(action), disable = ["off", "revert"].includes(action)
          if (!enable && !disable && action !== "status") throw Error(`Use /${name} on | off | status`)
          const session = await ctx.session.get({ sessionID })
          if (path.resolve(session.location.directory) !== path.resolve(ctx.location.directory) || session.location.workspaceID !== ctx.location.workspaceID) {
            throw Error("Session belongs to another location")
          }
          await ctx.permission.assert({ sessionID, action: enable || disable ? "edit" : "read", resources: [home],
            metadata: { plugin: "dsh-purge", operation: action } })
          if (stopped) throw Error("dsh-purge unloaded")
          const config = enable || disable ? await state.setEnabled(enable) : await state.read()
          await ctx.session.synthetic({ sessionID, text: `dsh-purge Clean：${config.enabled ? "开启" : "关闭"}。仅 OpenCode V4.1 Flash / DeepSeek V4.1 Flash 1017；下次主模型请求生效。保留原生审批与历史。`,
            description: `dsh-purge /${name} ${action}`, resume: false, delivery: "steer" })
        },
      })))
    } catch (error) {
      stopped = true
      await Promise.allSettled(registrations.map((item) => item.dispose()))
      state.clear()
      throw error
    }
    return async () => {
      stopped = true
      await Promise.allSettled(registrations.map((item) => item.dispose()))
      state.clear()
    }
  },
}
