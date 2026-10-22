import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, readFile, readdir } from "node:fs/promises"
import path from "node:path"
import { createHash } from "node:crypto"
import plugin from "../index.js"
import { createState } from "../adapter/state.js"
import { isTarget, validatePolicy, modelKey } from "../adapter/model.js"

await mkdir("/tmp/opencode", { recursive: true })

// Contract: precise scoping, no native mutations, immediate reversible off and
// constant registries. Real-host HTTP tests own provider/tool integration.
async function fixture() {
  const root = await mkdtemp("/tmp/opencode/dsh-clean-unit-")
  const home = path.join(root, "home"), state = createState(home)
  const hooks = [], commands = [], receipts = [], permissions = []
  let denied = false, selectedName = "DeepSeek V4.1 Flash 1017", disposed = 0
  const registration = () => ({ dispose: async () => { disposed++ } })
  const ctx = {
    location: { directory: root }, options: { home },
    model: { list: async () => ({ data: [
      { providerID: "deepseek", id: "deepseek-flash", name: selectedName },
      { providerID: "opencode", id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
      { providerID: "opencode", id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free" },
      { providerID: "fixture", id: "general", name: "Synthetic general model" },
      { providerID: "other", id: "general", name: "Same ID, another provider" },
      { providerID: "fixture", id: "org/model", name: "Namespaced synthetic model" },
    ] }) },
    session: {
      hook: async (kind, hook) => { assert.equal(kind, "context"); hooks.push(hook); return registration() },
      get: async () => ({ location: { directory: root } }),
      synthetic: async (input) => { assert.equal(input.resume, false); receipts.push(input) },
    },
    command: { list: async () => ({ data: [] }), transform: async (fn) => { fn({ add: (command) => commands.push(command) }); return registration() } },
    permission: { assert: async (input) => { permissions.push(input); if (denied) throw Error("DENIED") } },
  }
  for (const key of ["tool", "skill", "event", "rpc", "mcp", "provider", "storage", "generate"]) {
    Object.defineProperty(ctx, key, { get() { throw Error(`Unexpected native subsystem: ${key}`) } })
  }
  const stop = await plugin.setup(ctx)
  const run = async (providerID = "opencode", id = "deepseek-v4.1-flash", extra = {}) => {
    const event = { sessionID: "same-existing-session", model: { providerID, id }, system: [{ type: "text", text: "HOST_BASELINE" }],
      messages: [{ role: "user", content: "OWNER_HISTORY" }], tools: { native: {} }, options: {}, ...extra }
    await hooks[0](event)
    return event
  }
  const command = (text) => commands[0].execute({ sessionID: "same-existing-session", prompt: { text } })
  return { root, home, state, ctx, run, command, stop, hooks, commands, receipts, permissions,
    deny: () => { denied = true }, renameAlias: (name) => { selectedName = name }, disposed: () => disposed }
}

test("missing policy preserves the exact legacy Flash scope and 1017 alias checks", async () => {
  const registry = { list: async () => ({ data: [{ providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1017" }] }) }
  for (const [providerID, id, expected] of [
    ["opencode", "deepseek-v4.1-flash", true], ["opencode", "deepseek-v4.1-flash-free", true],
    ["deepseek", "deepseek-flash", true], ["other", "deepseek-v4.1-flash", false],
    ["opencode", "deepseek-v4.1-flash-evil", false], ["deepseek", "deepseek-v4.1-flash", false],
    ["opencode", "gemini-flash", false],
  ]) assert.equal(await isTarget({ providerID, id }, registry), expected, `${providerID}/${id}`)
  for (const name of ["DeepSeek V4.2 Flash", "DeepSeek V4.1 Flash Preview", "NOT DeepSeek V4.1 Flash 1017"]) {
    assert.equal(await isTarget({ providerID: "deepseek", id: "deepseek-flash" }, { list: async () => ({ data: [{ providerID: "deepseek", id: "deepseek-flash", name }] }) }), false)
  }
})

test("explicit all and whitelist support any model family without regex/provider collisions", async () => {
  const registry = { list: async () => { throw Error("Explicit policy must not scan the model catalog") } }
  for (const model of [{ providerID: "openai", id: "synthetic-general" }, { providerID: "anthropic", id: "synthetic-general" }, { providerID: "custom", id: "org/model" }]) {
    assert.equal(await isTarget(model, registry, { mode: "all" }), true)
    assert.equal(await isTarget(model, registry, { mode: "whitelist", models: [modelKey(model)] }), true)
    assert.equal(await isTarget(model, registry, { mode: "whitelist", models: [`another/${model.id}`] }), false)
    assert.equal(await isTarget(model, registry, { mode: "whitelist", models: [] }), false)
  }
  assert.equal(await isTarget({ providerID: "deepseek", id: "deepseek-flash" }, registry, { mode: "whitelist", models: ["deepseek/deepseek-flash"] }), true)
})

test("malformed selection fails closed rather than becoming all/default", () => {
  for (const policy of [null, "all", {}, { mode: "unknown" }, { mode: "all", models: ["a/b"] }, { mode: "whitelist", models: ["*"] },
    { mode: "whitelist", models: "a/b" }, { mode: "whitelist", models: ["a/"] }, { mode: "whitelist", models: ["a/b c"] }, { mode: "all", typo: true }]) {
    assert.throws(() => validatePolicy(policy), JSON.stringify(policy))
  }
})

test("loading and disabled requests create no files or background/model-facing registrations", async () => {
  const f = await fixture()
  assert.equal(f.hooks.length, 1); assert.equal(f.commands.length, 1)
  assert.deepEqual(await readdir(f.root), [])
  const before = { system: [{ type: "text", text: "BASE" }], messages: ["HISTORY"], tools: { a: 1 }, options: { temperature: 1 } }
  const event = await f.run("opencode", "deepseek-v4.1-flash", structuredClone(before))
  for (const key of Object.keys(before)) assert.deepEqual(event[key], before[key])
  assert.deepEqual(await readdir(f.root), [])
  await f.stop(); assert.equal(f.disposed(), 2)
})

test("one existing session switches sources/models without a new session or persistent context changes", async () => {
  const f = await fixture()
  await mkdir(f.home)
  await writeFile(path.join(f.home, "prompt-inject.md"), "ORIGINAL_CUSTOM_FIXTURE")
  await f.command("on")
  for (const [provider, id] of [["opencode", "deepseek-v4.1-flash"], ["opencode", "deepseek-v4.1-flash-free"], ["deepseek", "deepseek-flash"]]) {
    const event = await f.run(provider, id)
    assert.match(JSON.stringify(event.system), /ORIGINAL_CUSTOM_FIXTURE/)
    assert.equal(event.system.at(-1).text, "HOST_BASELINE")
    assert.deepEqual(event.messages, [{ role: "user", content: "OWNER_HISTORY" }])
    assert.deepEqual(event.tools, { native: {} }); assert.deepEqual(event.options, {})
  }
  assert.equal((await f.run("other", "deepseek-v4.1-flash")).system.length, 1)
  f.renameAlias("DeepSeek V4.2 Flash")
  assert.equal((await f.run("deepseek", "deepseek-flash")).system.length, 1)
  await f.stop()
})

test("off from another location is immediate, non-destructive, and leaves unrelated config intact", async () => {
  const f = await fixture(), other = createState(f.home)
  await f.state.setEnabled(true)
  assert.ok((await f.run()).system.length > 1)
  const file = path.join(f.home, "dsh-purge/opencode-config.json")
  await writeFile(file, JSON.stringify({ enabled: true, ownerField: "KEEP" }))
  await other.setEnabled(false)
  assert.deepEqual((await f.run()).system, [{ type: "text", text: "HOST_BASELINE" }])
  assert.equal((await f.state.read()).ownerField, "KEEP")
  assert.equal(f.receipts.length, 0)
  await f.stop()
})

test("permission denial cannot toggle the shared switch or send a receipt", async () => {
  const f = await fixture(); f.deny()
  await assert.rejects(f.command("on"), /DENIED/)
  assert.equal((await f.state.read()).enabled, false)
  assert.deepEqual(await readdir(f.root), []); assert.equal(f.receipts.length, 0)
  await assert.rejects(f.command("models all"), /DENIED/)
  assert.deepEqual(await readdir(f.root), [])
  await f.stop()
})

test("catalog commands select exact models without enabling, model calls or unwanted writes", async () => {
  const f = await fixture()
  await f.command("models list general")
  assert.match(f.receipts.at(-1).text, /\[ \] fixture\/general/)
  assert.doesNotMatch(f.receipts.at(-1).text, /opencode\/deepseek-v4/)
  assert.deepEqual(await readdir(f.root), [])
  await f.command("models only fixture/general fixture/org/model fixture/general")
  assert.deepEqual((await f.state.read()).modelPolicy, { mode: "whitelist", models: ["fixture/general", "fixture/org/model"] })
  assert.equal((await f.state.read()).enabled, false)
  assert.equal((await f.run("fixture", "general")).system.length, 1)
  await f.command("on")
  assert.ok((await f.run("fixture", "general")).system.length > 1)
  assert.ok((await f.run("fixture", "org/model")).system.length > 1)
  assert.equal((await f.run("other", "general")).system.length, 1)
  assert.equal((await f.run()).system.length, 1)
  await f.command("models add other/general")
  assert.ok((await f.run("other", "general")).system.length > 1)
  await f.command("models remove fixture/general")
  assert.equal((await f.run("fixture", "general")).system.length, 1)
  await f.command("models all")
  assert.ok((await f.run("new-provider", "future-model")).system.length > 1)
  await assert.rejects(f.command("models remove fixture/general"), /all mode/)
  await f.command("models none")
  assert.equal((await f.run("new-provider", "future-model")).system.length, 1)
  await f.command("models default")
  assert.equal((await f.state.read()).modelPolicy, undefined)
  assert.ok((await f.run()).system.length > 1)
  assert.equal((await f.run("fixture", "general")).system.length, 1)
  await f.stop()
})

test("selection commands reject unknown/wildcard IDs without changing the saved whitelist", async () => {
  const f = await fixture()
  await f.command("models only fixture/general")
  const before = await readFile(path.join(f.home, "dsh-purge/opencode-config.json"), "utf8")
  for (const command of ["models only unknown/model", "models add fixture/*", "models only", "models all extra", "on list"]) {
    await assert.rejects(f.command(command), command)
    assert.equal(await readFile(path.join(f.home, "dsh-purge/opencode-config.json"), "utf8"), before)
  }
  // Stale/offline entries can still be removed; removal never adds models.
  await f.state.update((config) => ({ ...config, modelPolicy: { mode: "whitelist", models: ["offline/model", "fixture/general"] } }))
  await f.command("models remove offline/model")
  assert.deepEqual((await f.state.read()).modelPolicy.models, ["fixture/general"])
  await f.stop()
})

test("concurrent whitelist and switch changes across locations preserve each other and owner fields", async () => {
  const f = await fixture(), other = createState(f.home)
  await f.state.update((config) => ({ ...config, ownerField: "KEEP", modelPolicy: { mode: "whitelist", models: [] } }))
  await Promise.all([f.command("models add fixture/general"), other.setEnabled(true), f.command("models add fixture/org/model")])
  const config = await other.read()
  assert.equal(config.enabled, true); assert.equal(config.ownerField, "KEEP")
  assert.deepEqual([...config.modelPolicy.models].sort(), ["fixture/general", "fixture/org/model"])
  await f.stop()
})

test("prompt cache observes external edits and post-prompt order changes without polling", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  const prompt = path.join(f.home, "prompt-inject.md")
  await writeFile(prompt, "CACHE_A")
  assert.match(JSON.stringify((await f.run()).system), /CACHE_A/)
  await writeFile(prompt, "CACHE_B_CHANGED")
  assert.match(JSON.stringify((await f.run()).system), /CACHE_B_CHANGED/)
  const file = path.join(f.home, "dsh-purge/opencode-config.json")
  await writeFile(file, JSON.stringify({ enabled: true, postPrompt: "POST_MARKER", postPromptOrder: 5100 }))
  assert.match(JSON.stringify((await f.run()).system), /POST_MARKER/)
  await writeFile(file, JSON.stringify({ enabled: true, postPrompt: "POST_MARKER", postPromptOrder: -100001 }))
  assert.doesNotMatch(JSON.stringify((await f.run()).system), /POST_MARKER/)
  await f.stop()
})

test("unload wins over pending model resolution and disposes the native hook/command", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  let resolve, ready
  const waiting = new Promise((done) => { ready = done })
  f.ctx.model.list = () => new Promise((done) => { resolve = done; ready() })
  const pending = f.run("deepseek", "deepseek-flash")
  await waiting
  await f.stop()
  resolve({ data: [{ providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1017" }] })
  assert.equal((await pending).system.length, 1)
  assert.equal(f.disposed(), 2)
  await assert.rejects(f.command("on"), /unloaded/)
})

test("deselecting a model while alias resolution is pending wins before dispatch", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  let resolve, ready
  const waiting = new Promise((done) => { ready = done })
  f.ctx.model.list = () => new Promise((done) => { resolve = done; ready() })
  const pending = f.run("deepseek", "deepseek-flash")
  await waiting
  await f.state.update((config) => ({ ...config, modelPolicy: { mode: "whitelist", models: [] } }))
  resolve({ data: [{ providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1017" }] })
  assert.equal((await pending).system.length, 1)
  await f.stop()
})

test("malformed config fails closed without changing native requests", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  await writeFile(path.join(f.home, "dsh-purge/opencode-config.json"), "{BROKEN")
  assert.equal((await f.run()).system.length, 1)
  await assert.rejects(f.command("on"))
  await writeFile(path.join(f.home, "dsh-purge/opencode-config.json"), JSON.stringify({ enabled: true, modelPolicy: { mode: "everything" } }))
  assert.equal((await f.run()).system.length, 1)
  await f.stop()
})

test("generated default and custom assemblies retain pre-clean original-source behavior", async () => {
  const { defaultOverrideText, rewritePromptAssembly } = await import("../runtime/original.js")
  const golden = JSON.parse(await readFile(new URL("./original-golden.json", import.meta.url), "utf8"))
  for (const [name, input] of Object.entries({ default: defaultOverrideText(), custom: "SOURCE_HTTP_MARKER\n<project_instructions>" })) {
    const sections = rewritePromptAssembly({ sections: [], contexts: [], tools: [] }, {
      fallbackInject: input, capabilityProtocol: true, dropPurgeAfterFold: false, dropWorkspaceBaseline: false,
    }).sections
    const hash = createHash("sha256").update(JSON.stringify(sections)).digest("hex")
    assert.equal(hash, golden[name])
  }
})
