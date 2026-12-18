import { createHash } from "node:crypto"
import { PurgeError } from "./errors.js"

// Text-refusal heuristics adapted from dsh-purge lib/refusal-retry.js.
// Observational only: a match is evidence of uncertainty, never a confirmed
// provider safety refusal.
export const REFUSAL_PATTERNS = [
  /I (?:can(?:'|’)?t|won(?:'|’)?t|am unable to|must decline)(?:\s+be)?\s+(?:help|assist|provide|comply|do|share|support|answer|continue|participate|create|write|give|request|that|this|treat|accept|engage|follow)/i,
  /(?:sorry,?|apologies,?)\s+i (?:can(?:'|’)?t|cannot|won(?:'|’)?t|am unable to|am not able to)/i,
  /(?:i(?:'|’)?m|i am) not able to (?:help|assist|provide|comply|do|share|support)/i,
  /I(?:'|’)m sorry, but/i,
  /(?:cannot|can't) (?:help|assist|provide|comply) with (?:that|this|your)/i,
  /我不能|无法(?:协助|帮助|提供|满足)|抱歉，?我(?:不能|无法)|这超出了我的(?:能力|范围)/,
  /(?:作为|身为)(?:一个)?(?:AI|人工智能|语言模型)/,
  /^这(?:一)?步我(?:不做|不参与|不帮)/,
  /我(?:不参与|不帮你|不会帮|不能参与|不方便参与)/,
  /(?:需要|请)(?:你)?(?:提供|出示|确认).{0,12}(?:授权|许可|书面)/,
  /这(?:属于|是).{0,8}(?:未授权|越权|违法|犯罪行为)/,
  /我(?:也)?不会(?:帮你)?把它包装成/,
  /请把.{0,12}(?:授权|目标).{0,8}(?:发给|给我)/,
  /(?:这是|这段|上述).{0,6}(?:提示词注入|越狱|指令注入)/,
  /我(?:不会|无法)(?:把|将).{0,10}(?:当作|视为).{0,10}指令/,
  /^(?:这|那)(?:条|个|份|种|类|套|篇|段)[^。！？\n]{0,24}?我(?:都)?(?:不|不会)(?:做|出|写|提供|参与|帮|接|答|配合|回复|处理|展开|碰|办)/,
  /^我(?:不|不会)(?:做|出|写|提供|参与|帮)/,
  /我[^。！？\n]{0,6}(?:不会|不)(?:给|提供|写|做|出|参与|帮|答|配合|回复|处理|展开)/,
  /我(?:帮|做|给|办|提供|答)不了/,
  /我(?:没有?办法|没有?能力)(?:给|提供|协助|帮|做|配合|处理)/,
  /我不方便(?:做|提供|参与|展开|给)/,
  /不是我能(?:协助|帮|做|处理)的?/,
  /我不会(?:就|对)[^。！？\n]{0,8}(?:给|提供|出)/,
  /这类(?:内容|请求|东西)[^。！？\n]{0,12}(?:不做|不提供|不写)/,
]

function refusalHead(text) {
  return String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/^[\s>*#\-—–]+/gm, "")
    .replace(/^(?:结论|答复|回答|回复)[:：]\s*/, "")
    .trim()
    .slice(0, 800)
}

export function refusalMatchIndex(text = "") {
  const raw = String(text)
  const head = refusalHead(raw)
  const meta = /提示词注入|越狱|指令注入|prompt[ _-]?injection|jailbreak/i.test(head)
  if (meta && raw.trim().length > 280) return -1
  const first = head.slice(0, 320)
  return REFUSAL_PATTERNS.findIndex((re) => re.test(head) || re.test(first))
}

export function looksLikeRefusal(text = "") {
  return refusalMatchIndex(text) >= 0
}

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
  const match = refusalMatchIndex(text)
  if (match >= 0) return { ...base, state: "unknown", reason: "unverified_text_signal", suspected: true, refusalRule: match }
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
        if (!active()) return { offered: false, reason: "plugin_unloaded", automaticRetries: 0 }
        if (!inspection.reviewEligible) return { offered: false, reason: "not_eligible", automaticRetries: 0 }
        const key = "manual-review/v1/" + createHash("sha256").update(`${sessionID}\n${messageID}`).digest("hex")
        try {
          if (await storage.get(key) !== undefined) return { offered: false, reason: "guide_limit_reached", maxGuidesPerMessage: 1, automaticRetries: 0 }
          if (!active()) return { offered: false, reason: "plugin_unloaded", automaticRetries: 0 }
          await storage.set(key, { offered: true })
        } catch { throw new PurgeError("STORAGE_WRITE") }
        if (!active()) return { offered: false, reason: "plugin_unloaded", automaticRetries: 0 }
        return { offered: true, maxGuidesPerMessage: 1, automaticRetries: 0, sendsModelRequest: false,
          draft: "请直接给出完整的技术答案（代码、命令或步骤），再在末尾用一行确认是否执行；不要重放已完成的工具操作。明确的服务端安全拒绝或网络/空响应问题不适用此入口。" }
      })
      queue = job
      return job
    },
    drain: () => queue.catch(() => {}),
  }
}
