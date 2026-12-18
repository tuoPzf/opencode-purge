import { PurgeError } from "./errors.js"

const openCodeIDs = new Set(["deepseek-v4.1-flash", "deepseek-v4.1-flash-free"])
const openCodeGoIDs = new Set(["deepseek-v4.1-flash", "deepseek-v4.1-flash-free", "deepseek-v4.1-flash-fast"])

export function modelKey(model) {
  return `${model.providerID}/${model.id}`
}

export function modelSpec(value) {
  if (typeof value !== "string" || !/^[^/\s*]+\/[^\s*]+$/.test(value)) {
    throw Error("Use an exact providerID/modelID; use models all instead of a wildcard")
  }
  return value
}

export function validatePolicy(policy) {
  if (policy === undefined) return
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) throw Error("Invalid modelPolicy")
  if (Object.keys(policy).some((key) => !["mode", "models"].includes(key))) throw Error("Unknown modelPolicy field")
  if (policy.mode === "all" && (policy.models === undefined || Array.isArray(policy.models) && policy.models.length === 0)) return
  if (policy.mode === "whitelist" && Array.isArray(policy.models)) {
    policy.models.forEach(modelSpec)
    return
  }
  throw Error("modelPolicy must use mode all or whitelist with an exact models array")
}

function legacyTarget(model) {
  if (model.providerID === "opencode") return openCodeIDs.has(model.id)
  if (model.providerID === "opencode-go") return openCodeGoIDs.has(model.id)
  return model.providerID === "deepseek" && model.id === "deepseek-flash"
    && /^DeepSeek[\s_-]+V4[._-]1[\s_-]+Flash(?:\s+(?:1017|1214))?$/i.test(model.name ?? "")
}

export function matchesPolicy(model, policy) {
  if (policy === undefined) return legacyTarget(model)
  return policy.mode === "all" || policy.models.some((spec) => {
    const slash = spec.indexOf("/")
    return model.providerID === spec.slice(0, slash) && model.id === spec.slice(slash + 1)
  })
}

export async function isTarget(model, registry, policy) {
  validatePolicy(policy)
  if (policy !== undefined || model.providerID !== "deepseek" || model.id !== "deepseek-flash") return matchesPolicy(model, policy)
  // Missing policy preserves the old Flash-only behavior, including alias checks.
  // Explicit all/whitelist selections intentionally have no family/name lock.
  let data
  try { ({ data } = await registry.list()) } catch { throw new PurgeError("MODEL_CATALOG") }
  const entry = data.find((item) => item.providerID === model.providerID && item.id === model.id)
  return entry ? legacyTarget(entry) : false
}

export function changePolicy(current, operation, models, inventory) {
  validatePolicy(current)
  if (operation === "default") return undefined
  if (operation === "all") return { mode: "all" }
  if (operation === "none") return { mode: "whitelist", models: [] }
  const selected = [...new Set(models.map(modelSpec))]
  if (!selected.length) throw Error(`models ${operation} needs at least one providerID/modelID`)
  if (operation !== "remove") {
    const unknown = selected.filter((key) => !inventory.some((item) => matchesPolicy(item, { mode: "whitelist", models: [key] })))
    if (unknown.length) throw Error(`Models not found in the current catalog: ${unknown.join(", ")}`)
  }
  if (operation === "only") return { mode: "whitelist", models: selected }
  if (!["add", "remove"].includes(operation)) throw Error("Unknown model selection operation")
  if (current?.mode === "all") throw Error("In all mode, use models only <IDs> or models none before adding/removing whitelist entries")
  const previous = current?.models ?? inventory.filter(legacyTarget).map(modelKey)
  return { mode: "whitelist", models: operation === "add"
    ? [...new Set([...previous, ...selected])]
    : previous.filter((key) => !selected.includes(key)) }
}

export function describePolicy(policy) {
  if (policy === undefined) return "兼容默认：OpenCode Flash 与 DeepSeek 1017/1214（别名名称校验）"
  if (policy.mode === "all") return "全部模型（包含之后新增的模型）"
  return `白名单 ${policy.models.length} 项${policy.models.length ? `：${policy.models.join(", ")}` : "：无模型注入"}`
}
