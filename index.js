import path from "node:path"
import { createState } from "./adapter/state.js"
import { isTarget, modelKey, matchesPolicy, changePolicy, describePolicy } from "./adapter/model.js"
import { createContextHook } from "./adapter/context.js"
import { createDiagnostics } from "./adapter/diagnostics.js"
import { inspectRefusal, createManualReview } from "./adapter/refusal.js"
import { PurgeError } from "./adapter/errors.js"
import metadata from "./package.json" with { type: "json" }

// Only adapt request assembly. Original prompt processing is built from the
// pinned upstream source; no host patch, session rewrite or model-facing tool.
export default {
  id: "dsh-purge",
  async setup(ctx) {
    const home = path.resolve(ctx.location.directory, ctx.options.home ?? ".opencode/dsh-purge")
    const state = createState(home)
    const registrations = []
    let stopped = false, review
    const diagnostics = createDiagnostics(metadata.version, ctx.app?.version)
    const active = () => !stopped
    // OpenCode 2.1's TUI renders a generic synthetic notice from `description`
    // only and drops `text`. Carry the full body in both fields: the TUI shows
    // it inline, while existing inbox/context consumers keep using `text`.
    const receipt = async (sessionID, action, text) => {
      if (stopped) return
      await ctx.session.synthetic({ sessionID, text,
        description: `OpenCode Purge /${action}\n${text}`, resume: false, delivery: "steer" })
    }
    const commandExecutor = (execute) => async (input) => {
      try { return await execute(input) } catch (error) {
        if (!stopped && error instanceof PurgeError) diagnostics.failure(error, "command")
        throw error
      }
    }
    try {
      registrations.push(await ctx.session.hook("context", createContextHook(state, ctx.model, diagnostics, active)))
      const commands = new Set((await ctx.command.list()).data.map((item) => item.name))
      const name = commands.has("purge") ? "dsh-purge" : "purge"
      if (commands.has(name)) throw Error("dsh-purge command name is already registered")
      registrations.push(await ctx.command.transform((editor) => editor.add({
        name,
        description: "原提示词 on/off；status 诊断；models 范围；refusal 检测；retry 人工复核（均不调用模型）",
        execute: commandExecutor(async ({ sessionID, prompt }) => {
          if (stopped) throw Error("dsh-purge unloaded")
          const words = String(prompt.text ?? "").trim().split(/\s+/).filter(Boolean)
          const [rawAction = "status", rawOperation = "list", ...arguments_] = words
          const action = rawAction.toLowerCase(), operation = rawOperation.toLowerCase()
          const enable = ["on", "apply"].includes(action), disable = ["off", "revert"].includes(action)
          const selection = action === "models"
          const inspection = action === "refusal" || action === "retry"
          if (!enable && !disable && action !== "status" && !selection && !inspection) throw Error(`Use /${name} on | off | status | models | refusal | retry`)
          if (selection && !["list", "all", "only", "add", "remove", "none", "default"].includes(operation)) throw Error("Use models list [filter] | all | only <IDs> | add <IDs> | remove <IDs> | none | default")
          if (selection && ["all", "none", "default"].includes(operation) && arguments_.length) throw Error(`models ${operation} does not take model IDs`)
          if (!selection && words.length > 1) throw Error(`Use /${name} ${action} without additional arguments`)
          const session = await ctx.session.get({ sessionID })
          if (path.resolve(session.location.directory) !== path.resolve(ctx.location.directory) || session.location.workspaceID !== ctx.location.workspaceID) {
            throw Error("Session belongs to another location")
          }
          const edit = enable || disable || selection && operation !== "list" || action === "retry"
          await ctx.permission.assert({ sessionID, action: edit ? "edit" : "read", resources: [home],
            metadata: { plugin: "dsh-purge", operation: selection ? `models ${operation}` : action } })
          if (stopped) throw Error("dsh-purge unloaded")
          if (action === "status") {
            let config, promptInfo = null, matched = "unknown", valid = false
            try {
              config = await state.read(); valid = true
              if (session.model) matched = await isTarget(session.model, ctx.model, config.modelPolicy)
              const assembly = await state.assembly(config)
              promptInfo = { sha256: assembly.sha256, bytes: assembly.bytes, sections: assembly.sections.length, source: assembly.source }
              diagnostics.recover()
            } catch (error) { diagnostics.failure(error, "status") }
            const report = { ...diagnostics.snapshot(sessionID), configValid: valid, enabled: config?.enabled ?? "unknown",
              policy: config ? describePolicy(config.modelPolicy) : "invalid", currentModel: session.model ?? null,
              modelMatches: matched, prompt: promptInfo }
            await receipt(sessionID, `${name} status`, `OpenCode Purge 状态（仅本次加载内的观测；不含提示词正文）：\n${JSON.stringify(report, null, 2)}`)
            return
          }
          if (inspection) {
            let report
            try {
              const messages = await ctx.session.context({ sessionID })
              report = inspectRefusal(messages)
              if (action === "retry") {
                review ??= createManualReview(ctx.storage)
                const last = messages.findLast((item) => item.type === "assistant")
                report = { ...report, manualReview: await review.guide(sessionID, last?.id, report, active) }
              }
            } catch (error) {
              report = { state: "unknown", error: diagnostics.failure(error instanceof PurgeError ? error : new PurgeError("CONTEXT_READ"), action) }
            }
            await receipt(sessionID, `${name} ${action}`, `OpenCode Purge 按需检测：不确定的文本线索不认定为拒答；不会发送请求或重放工具。\n${JSON.stringify(report, null, 2)}`)
            return
          }
          let inventory = []
          if (selection && ["list", "only", "add", "remove"].includes(operation)) {
            try { inventory = (await ctx.model.list()).data } catch { throw new PurgeError("MODEL_CATALOG") }
          }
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
          await receipt(sessionID, `${name} ${selection ? `models ${operation}` : action}`,
            `dsh-purge Clean：${config.enabled ? "开启" : "关闭"}。${describePolicy(config.modelPolicy)}。下次主模型请求生效；保留原生审批与历史。`
            + (selection && !edit ? `\n[x] 表示模型已选中；总开关关闭时仍不注入。\n${listed.join("\n") || "未找到匹配模型。"}` : ""))
        }),
      })))
    } catch (error) {
      stopped = true
      await Promise.allSettled(registrations.map((item) => item.dispose()))
      state.clear()
      diagnostics.dispose()
      throw error
    }
    return async () => {
      stopped = true
      await Promise.allSettled(registrations.map((item) => item.dispose()))
      state.clear()
      diagnostics.dispose()
    }
  },
}
