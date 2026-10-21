const openCodeIDs = new Set(["deepseek-v4.1-flash", "deepseek-v4.1-flash-free"])

export async function isTarget(model, registry) {
  if (model.providerID === "opencode") return openCodeIDs.has(model.id)
  if (model.providerID !== "deepseek" || model.id !== "deepseek-flash") return false
  // The mutable alias must still resolve to V4.1 Flash, not a future release.
  const { data } = await registry.list()
  const entry = data.find((item) => item.providerID === "deepseek" && item.id === "deepseek-flash")
  return /^DeepSeek[\s_-]+V4[._-]1[\s_-]+Flash(?:\s+1017)?$/i.test(entry?.name ?? "")
}
