import path from "node:path"
import { createState } from "./adapter/state.js"
import { isTarget, modelKey, matchesPolicy, changePolicy, describePolicy } from "./adapter/model.js"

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
          const config = await state.read()
          if (!config.enabled) { state.clear(); return }
          if (!await isTarget(event.model, ctx.model, config.modelPolicy) || stopped) return
          const sections = await state.sections(config)
          // Off/unload can win while the lazy import or disk read is pending.
          if (stopped) return
          const current = await state.read()
          if (!current.enabled || !await isTarget(event.model, ctx.model, current.modelPolicy) || stopped) { state.clear(); return }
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
        description: "原提示词：on / off / status；models 选择全模型或白名单（不调用模型）",
        execute: async ({ sessionID, prompt }) => {
          if (stopped) throw Error("dsh-purge unloaded")
          const words = String(prompt.text ?? "").trim().split(/\s+/).filter(Boolean)
          const [rawAction = "status", rawOperation = "list", ...arguments_] = words
          const action = rawAction.toLowerCase(), operation = rawOperation.toLowerCase()
          const enable = ["on", "apply"].includes(action), disable = ["off", "revert"].includes(action)
          const selection = action === "models"
          if (!enable && !disable && action !== "status" && !selection) throw Error(`Use /${name} on | off | status | models`)
          if (selection && !["list", "all", "only", "add", "remove", "none", "default"].includes(operation)) throw Error("Use models list [filter] | all | only <IDs> | add <IDs> | remove <IDs> | none | default")
          if (selection && ["all", "none", "default"].includes(operation) && arguments_.length) throw Error(`models ${operation} does not take model IDs`)
          if (!selection && words.length > 1) throw Error(`Use /${name} ${action} without additional arguments`)
          const session = await ctx.session.get({ sessionID })
          if (path.resolve(session.location.directory) !== path.resolve(ctx.location.directory) || session.location.workspaceID !== ctx.location.workspaceID) {
            throw Error("Session belongs to another location")
          }
          const edit = enable || disable || selection && operation !== "list"
          await ctx.permission.assert({ sessionID, action: edit ? "edit" : "read", resources: [home],
            metadata: { plugin: "dsh-purge", operation: selection ? `models ${operation}` : action } })
          if (stopped) throw Error("dsh-purge unloaded")
          const inventory = selection ? (await ctx.model.list()).data : []
          if (stopped) throw Error("dsh-purge unloaded")
          const config = selection && edit ? await state.update((current) => {
            const modelPolicy = changePolicy(current.modelPolicy, operation, arguments_, inventory)
            const next = { ...current }
            if (modelPolicy === undefined) delete next.modelPolicy
            else next.modelPolicy = modelPolicy
            return next
          }) : enable || disable ? await state.setEnabled(enable) : await state.read()
          const filter = arguments_.join(" ").toLowerCase()
          const listed = selection && !edit ? inventory
            .filter((item) => `${modelKey(item)} ${item.name}`.toLowerCase().includes(filter))
            .sort((a, b) => modelKey(a).localeCompare(modelKey(b)))
            .map((item) => `${matchesPolicy(item, config.modelPolicy) ? "[x]" : "[ ]"} ${modelKey(item)} — ${item.name}`) : []
          await ctx.session.synthetic({ sessionID, text: `dsh-purge Clean：${config.enabled ? "开启" : "关闭"}。${describePolicy(config.modelPolicy)}。下次主模型请求生效；保留原生审批与历史。`
            + (selection && !edit ? `\n[x] 表示模型已选中；总开关关闭时仍不注入。\n${listed.join("\n") || "未找到匹配模型。"}` : ""),
            description: `dsh-purge /${name} ${selection ? `models ${operation}` : action}`, resume: false, delivery: "steer" })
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
