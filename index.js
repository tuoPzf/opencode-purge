import path from "node:path"
import { createState } from "./adapter/state.js"
import { isTarget, modelKey, matchesPolicy, changePolicy, describePolicy } from "./adapter/model.js"
import { createContextHook } from "./adapter/context.js"
import { createDiagnostics } from "./adapter/diagnostics.js"
import { inspectRefusal, createManualReview } from "./adapter/refusal.js"
import { PurgeError } from "./adapter/errors.js"
import { configWarnings, profileFor } from "./adapter/profiles.js"
import { createTransportDiagnostics } from "./adapter/transport.js"
import { createLateRewrite } from "./adapter/late.js"
import { promptVersionOf, nativeModeOf, injectPositionOf, boostEnabled, lateEnabled, lateModeOf, latePositionOf, agentsOf } from "./adapter/config.js"
import metadata from "./package.json" with { type: "json" }

// Only adapt request assembly. Original prompt processing is built from the
// pinned upstream source; no host patch, session rewrite or model-facing tool.
export default {
  id: "opencode-purge",
  async setup(ctx) {
    const home = path.resolve(ctx.location.directory, ctx.options.home ?? ".opencode/opencode-purge")
    const registrations = []
    let stopped = false, review
    const diagnostics = createDiagnostics(metadata.version, ctx.app?.version)
    const active = () => !stopped
    const state = createState(home, { active })
    const transport = createTransportDiagnostics(state, ctx.model, active)
    const lateRewrite = createLateRewrite(state, ctx.model, diagnostics, active)
    const receipt = async (sessionID, action, text) => {
      if (stopped) return
      // Native commands have no general WebUI result channel. A synthetic inbox
      // receipt becomes later model context even after /purge off. Never create
      // that residue; use a fixed plugin log channel instead, without body data.
      console.info(`[opencode-purge] command ${action}: ${text}`)
    }
    const commandExecutor = (execute) => async (input) => {
      try { return await execute(input) } catch (error) {
        if (!stopped && error instanceof PurgeError) diagnostics.failure(error, "command")
        throw error
      }
    }
    try {
      registrations.push(await ctx.session.hook("context", createContextHook(state, ctx.model, diagnostics, active, transport)))
      for (const [name, handler] of [["http.request", async (event) => { await lateRewrite(event); return transport.request(event) }],
        ["http.response", transport.response], ["experimental.ws.send", transport.websocket]]) {
        try {
          const registration = await ctx.session.hook(name, handler)
          if (!registration || typeof registration.dispose !== "function") throw new PurgeError("TRANSPORT_HOOK_UNAVAILABLE")
          registrations.push(registration)
          transport.capability(name)
        } catch { diagnostics.failure(new PurgeError("TRANSPORT_HOOK_UNAVAILABLE"), "transport-registration") }
      }
      const commands = new Set((await ctx.command.list()).data.map((item) => item.name))
      const name = commands.has("purge") ? "opencode-purge" : "purge"
      if (commands.has(name)) throw Error("opencode-purge command name is already registered")
      registrations.push(await ctx.command.transform((editor) => editor.add({
        name,
        description: "on/off；status；models；trace on/off/status；refusal；retry。脱敏回执写插件日志，不进入模型上下文",
        execute: commandExecutor(async ({ sessionID, prompt }) => {
          if (stopped) throw Error("opencode-purge unloaded")
          const words = String(prompt.text ?? "").trim().split(/\s+/).filter(Boolean)
          const [rawAction = "status", rawOperation = "list", ...arguments_] = words
          const action = rawAction.toLowerCase(), operation = rawOperation.toLowerCase()
          const enable = ["on", "apply"].includes(action), disable = ["off", "revert"].includes(action)
          const selection = action === "models"
          const inspection = action === "refusal" || action === "retry"
          const tracing = action === "trace"
          const traceOperation = words.length > 1 ? operation : "status"
          if (!enable && !disable && action !== "status" && !selection && !inspection && !tracing) throw Error(`Use /${name} on | off | status | models | trace | refusal | retry`)
          if (selection && !["list", "all", "only", "add", "remove", "none", "default"].includes(operation)) throw Error("Use models list [filter] | all | only <IDs> | add <IDs> | remove <IDs> | none | default")
          if (selection && ["all", "none", "default"].includes(operation) && arguments_.length) throw Error(`models ${operation} does not take model IDs`)
          if (tracing && (!["on", "off", "status"].includes(traceOperation) || words.length > 2)) throw Error("Use trace on | off | status")
          if (!selection && !tracing && words.length > 1) throw Error(`Use /${name} ${action} without additional arguments`)
          const session = await ctx.session.get({ sessionID })
          if (path.resolve(session.location.directory) !== path.resolve(ctx.location.directory) || session.location.workspaceID !== ctx.location.workspaceID) {
            throw Error("Session belongs to another location")
          }
          const edit = enable || disable || selection && operation !== "list" || action === "retry" || tracing && traceOperation !== "status"
          await ctx.permission.assert({ sessionID, action: edit ? "edit" : "read", resources: [home],
            metadata: { plugin: "opencode-purge", operation: selection ? `models ${operation}` : action } })
          if (stopped) throw Error("opencode-purge unloaded")
          if (action === "status") {
            let config, promptInfo = null, matched = "unknown", valid = false
            try {
              config = await state.read(); valid = true
              if (session.model) matched = await isTarget(session.model, ctx.model, config.modelPolicy)
              if (!config.enabled || config.diagnostics?.transport !== true) transport.clear()
              const assembly = await state.assembly(config, session.model)
              promptInfo = { sha256: assembly.sha256, bytes: assembly.bytes, sections: assembly.sections.length,
                tailSections: assembly.tailSections?.length ?? 0, source: assembly.source, format: assembly.format,
                promptVersion: assembly.promptVersion, promptSource: assembly.promptSource, promptSha256: assembly.promptSha256,
                promptMigration: assembly.promptMigration ?? null }
              diagnostics.recover()
            } catch (error) { diagnostics.failure(error, "status") }
            const report = { ...diagnostics.snapshot(sessionID), configValid: valid, enabled: config?.enabled ?? "unknown",
              policy: config ? describePolicy(config.modelPolicy) : "invalid", currentModel: session.model ?? null,
              modelMatches: matched, prompt: promptInfo, warnings: config ? configWarnings(config) : [],
              profileResolution: !session.model && config?.promptProfiles ? "session_model_unresolved" : profileFor(config ?? {}, session.model) ? "exact-model" : "bundled-default",
              promptVersion: config ? promptVersionOf(config) : "unknown",
              nativePromptMode: config ? nativeModeOf(config) : "unknown",
              injectPosition: config ? injectPositionOf(config) : "unknown",
              boost: config ? boostEnabled(config) : "unknown",
              late: config ? lateEnabled(config) : "unknown",
              lateMode: config ? lateModeOf(config) : "unknown",
              latePosition: config ? latePositionOf(config) : "unknown",
              agents: config ? agentsOf(config) : [],
              transportEnabled: config?.enabled === true && config?.diagnostics?.transport === true,
              transport: transport.snapshot(sessionID) }
            await receipt(sessionID, `${name} status`, `OpenCode Purge 状态（仅本次加载内的观测；不含提示词正文）：\n${JSON.stringify(report, null, 2)}`)
            return
          }
          if (tracing) {
            const config = traceOperation === "status" ? await state.read() : await state.update((current) => ({ ...current, diagnostics: { transport: traceOperation === "on" } }))
            if (!config.enabled || config.diagnostics?.transport !== true || traceOperation === "on") transport.clear()
            await receipt(sessionID, `${name} trace ${traceOperation}`, JSON.stringify({ enabled: config.enabled,
              transportEnabled: config.enabled && config.diagnostics?.transport === true,
              note: "Opt-in, bounded instruction-field hashes only. Observation does not edit requests; late rewrite is a separate fail-open feature.",
              ...transport.snapshot(sessionID) }, null, 2))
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
          if (stopped) throw Error("opencode-purge unloaded")
          const config = selection && edit ? await state.update((current) => {
            const modelPolicy = changePolicy(current.modelPolicy, operation, arguments_, inventory)
            const next = { ...current }
            if (modelPolicy === undefined) delete next.modelPolicy
            else next.modelPolicy = modelPolicy
            return next
          }) : enable || disable ? await state.setEnabled(enable) : await state.read()
          if (disable || selection && edit) transport.clear()
          const filter = arguments_.join(" ").toLowerCase()
          const listed = selection && !edit ? inventory
            .filter((item) => `${modelKey(item)} ${item.name}`.toLowerCase().includes(filter))
            .sort((a, b) => modelKey(a).localeCompare(modelKey(b)))
            .map((item) => `${matchesPolicy(item, config.modelPolicy) ? "[x]" : "[ ]"} ${modelKey(item)} — ${item.name}`) : []
          await receipt(sessionID, `${name} ${selection ? `models ${operation}` : action}`,
            `opencode-purge：${config.enabled ? "开启" : "关闭"}。${describePolicy(config.modelPolicy)}。下次主模型请求生效；保留原生审批与历史。`
            + (selection && !edit ? `\n[x] 表示模型已选中；总开关关闭时仍不注入。\n${listed.join("\n") || "未找到匹配模型。"}` : ""))
        }),
      })))
    } catch (error) {
      stopped = true
      transport.clear()
      await Promise.all([state.drain(), review?.drain()])
      await Promise.allSettled(registrations.map((item) => item.dispose()))
      state.clear()
      transport.clear()
      diagnostics.dispose()
      throw error
    }
    return async () => {
      stopped = true
      transport.clear()
      await Promise.all([state.drain(), review?.drain()])
      await Promise.allSettled(registrations.map((item) => item.dispose()))
      state.clear()
      transport.clear()
      diagnostics.dispose()
    }
  },
}
