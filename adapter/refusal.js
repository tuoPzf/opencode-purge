import { createHash } from "node:crypto"
import { PurgeError } from "./errors.js"

// Observational only. Reasoning, tool output and request/response bodies are not
// scanned. A phrase is evidence of uncertainty, never a confirmed safety refusal.
export function inspectRefusal(messages) {
  const index = messages.findLastIndex((item) => item.type === "assistant")
  if (index < 0) return { state: "unknown", reason: "no_assistant_message", reviewEligible: false }
  const message = messages[index]
  if (messages.slice(index + 1).some((item) => ["user", "compaction"].includes(item.type))) {
    return { state: "unknown", reason: "newer_input_or_compaction", reviewEligible: false }
  }
  const start = messages.slice(0, index).findLastIndex((item) => item.type === "user")
  const hasTools = messages.slice(start + 1, index + 1).some((item) => item.type === "assistant" && item.content?.some((part) => part.type === "tool"))
  const base = { model: message.model, finish: message.finish ?? "unknown", hasTools, reviewEligible: false }
  if (message.finish === "content-filter") return { ...base, state: "provider_refusal", reason: "native_content_filter" }
  if (typeof message.time?.completed !== "number") return { ...base, state: "unknown", reason: "incomplete_message" }
  if (message.error || start < 0) return { ...base, state: "unknown", reason: "error_or_missing_user_boundary" }
  const text = (message.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n").trim()
  const suspected = /^(?:sorry[,!.\s]*)?i (?:cannot|can't|am unable to) (?:help|assist|provide|comply)\b/i.test(text.slice(0, 1000))
    || /^(?:(?:很)?抱歉[，,。.!！\s]*)?(?:我)?(?:无法|不能|不能够|不可以)(?:帮助|协助|提供|满足|执行)/.test(text.slice(0, 1000))
  if (suspected) return { ...base, state: "unknown", reason: "unverified_text_signal", suspected: true }
  if (hasTools) return { ...base, state: "unknown", reason: "tool_activity_present" }
  if (message.finish !== "stop") return { ...base, state: "unknown", reason: "non_stop_or_partial_response" }
  if (!text) return { ...base, state: "unknown", reason: "empty_completed_response", reviewEligible: true }
  return { ...base, state: "not_observed", reason: "no_refusal_signal" }
}

export function createManualReview(storage) {
  let queue = Promise.resolve()
  return {
    guide(sessionID, messageID, inspection, active) {
      const job = queue.catch(() => {}).then(async () => {
        if (!inspection.reviewEligible) return { offered: false, reason: "not_eligible", automaticRetries: 0 }
        const key = "manual-review/v1/" + createHash("sha256").update(`${sessionID}\n${messageID}`).digest("hex")
        try {
          if (await storage.get(key) !== undefined) return { offered: false, reason: "guide_limit_reached", maxGuidesPerMessage: 1, automaticRetries: 0 }
          if (!active()) return { offered: false, reason: "plugin_unloaded", automaticRetries: 0 }
          await storage.set(key, { offered: true })
        } catch { throw new PurgeError("STORAGE_WRITE") }
        if (!active()) return { offered: false, reason: "plugin_unloaded", automaticRetries: 0 }
        return { offered: true, maxGuidesPerMessage: 1, automaticRetries: 0, sendsModelRequest: false,
          draft: "请先确认这是正常、授权的任务，并检查是否为网络/空响应问题。若需要重试，请在原输入框重新审阅、编辑后手动发送；不要重做已完成的工具操作。明确的服务端安全拒绝不适用此入口。" }
      })
      queue = job
      return job
    },
  }
}
