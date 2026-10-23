import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, writeFile, readFile, readdir } from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "node:os"
import { createHash } from "node:crypto"
import plugin from "../index.js"
import { createState } from "../adapter/state.js"
import { isTarget, validatePolicy, modelKey } from "../adapter/model.js"
import { inspectRefusal, createManualReview } from "../adapter/refusal.js"
import { createContextHook } from "../adapter/context.js"
import { createDiagnostics } from "../adapter/diagnostics.js"

const temporaryRoot = process.env.DSH_TEST_TMP ?? (process.platform === "win32" ? path.join(tmpdir(), "opencode-purge-tests") : "/tmp/opencode")
await mkdir(temporaryRoot, { recursive: true })

// Contract: precise scoping, no native mutations, immediate reversible off and
// constant registries. Real-host HTTP tests own provider/tool integration.
async function fixture({ storage } = {}) {
  const root = await mkdtemp(path.join(temporaryRoot, "dsh-clean-unit-"))
  const home = path.join(root, "home"), state = createState(home)
  const hooks = [], commands = [], receipts = [], permissions = []
  let denied = false, selectedName = "DeepSeek V4.1 Flash 1017", disposed = 0
  const registration = () => ({ dispose: async () => { disposed++ } })
  const ctx = {
    app: { version: "2.0.32-fixture" },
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
      get: async () => ({ location: { directory: root }, model: { providerID: "opencode", id: "deepseek-v4.1-flash" } }),
      context: async () => [],
      synthetic: async (input) => { assert.equal(input.resume, false); receipts.push(input) },
    },
    command: { list: async () => ({ data: [] }), transform: async (fn) => { fn({ add: (command) => commands.push(command) }); return registration() } },
    permission: { assert: async (input) => { permissions.push(input); if (denied) throw Error("DENIED") } },
  }
  if (storage) ctx.storage = storage
  for (const key of ["tool", "skill", "event", "rpc", "mcp", "provider", ...storage ? [] : ["storage"], "generate"]) {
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
  const file = path.join(f.home, "opencode-purge/opencode-config.json")
  await writeFile(file, JSON.stringify({ enabled: true, ownerField: "KEEP" }))
  await other.setEnabled(false)
  assert.deepEqual((await f.run()).system, [{ type: "text", text: "HOST_BASELINE" }])
  assert.equal((await f.state.read()).ownerField, "KEEP")
  assert.equal(f.receipts.length, 0)
  await f.stop()
})

test("a config from the previous directory name is still read, and the next write lands on the new path", async () => {
  const f = await fixture()
  await mkdir(path.join(f.home, "dsh-purge"), { recursive: true })
  await writeFile(path.join(f.home, "dsh-purge/opencode-config.json"),
    JSON.stringify({ enabled: true, modelPolicy: { mode: "all" }, ownerField: "LEGACY" }))
  assert.equal((await f.state.read()).ownerField, "LEGACY")
  assert.ok((await f.run()).system.length > 1)
  await f.state.setEnabled(false)
  const fresh = JSON.parse(await readFile(path.join(f.home, "opencode-purge/opencode-config.json"), "utf8"))
  assert.equal(fresh.enabled, false)
  const legacy = JSON.parse(await readFile(path.join(f.home, "dsh-purge/opencode-config.json"), "utf8"))
  assert.equal(legacy.enabled, true)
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
  const before = await readFile(path.join(f.home, "opencode-purge/opencode-config.json"), "utf8")
  for (const command of ["models only unknown/model", "models add fixture/*", "models only", "models all extra", "on list"]) {
    await assert.rejects(f.command(command), command)
    assert.equal(await readFile(path.join(f.home, "opencode-purge/opencode-config.json"), "utf8"), before)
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
  const file = path.join(f.home, "opencode-purge/opencode-config.json")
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
  await writeFile(path.join(f.home, "opencode-purge/opencode-config.json"), "{BROKEN")
  assert.equal((await f.run()).system.length, 1)
  await assert.rejects(f.command("on"))
  await writeFile(path.join(f.home, "opencode-purge/opencode-config.json"), JSON.stringify({ enabled: true, modelPolicy: { mode: "everything" } }))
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

const status = async (f) => {
  await f.command("status")
  return JSON.parse(f.receipts.at(-1).text.split("：\n")[1])
}

test("status reports loaded/config/model/hash and per-session attempts without revealing prompt text", async () => {
  const f = await fixture()
  const initial = await status(f)
  assert.equal(initial.loaded, true); assert.equal(initial.enabled, false)
  assert.equal(initial.configValid, true); assert.equal(initial.modelMatches, true)
  assert.equal(initial.hostVersion, "2.0.32-fixture"); assert.equal(initial.lastInjection, null)
  assert.deepEqual(await readdir(f.root), [])
  await f.state.setEnabled(true)
  await writeFile(path.join(f.home, "prompt-inject.md"), "PRIVATE_SYSTEM_SENTINEL")
  const event = await f.run()
  const report = await status(f)
  assert.equal(report.lastAttempt.outcome, "injected")
  assert.equal(report.lastInjection.injection.sha256, report.prompt.sha256)
  assert.equal(report.prompt.bytes, event.system.slice(0, -1).reduce((n, item) => n + Buffer.byteLength(item.text), 0))
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_SYSTEM_SENTINEL|OWNER_HISTORY/)
  await f.run(undefined, undefined, { sessionID: "another-session" })
  assert.equal((await status(f)).lastAttempt.at, report.lastAttempt.at)
  await f.stop()
})

test("corrupt config stays diagnosable, errors redact parser content, and recovery is observable", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  const file = path.join(f.home, "opencode-purge/opencode-config.json")
  await writeFile(file, '{"enabled":true,"secret":"DO_NOT_DISCLOSE" BROKEN}')
  await f.run()
  const broken = await status(f)
  assert.equal(broken.configValid, false); assert.equal(broken.enabled, "unknown")
  assert.equal(broken.lastError.code, "CONFIG_PARSE")
  assert.doesNotMatch(JSON.stringify(broken), /DO_NOT_DISCLOSE|BROKEN|secret/)
  await writeFile(file, JSON.stringify({ enabled: true }))
  await f.run()
  assert.equal((await status(f)).lastError.recovered, true)
  await f.stop()
})

test("repeated and concurrent Hook invocation is idempotent and does not mutate incoming arrays", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  const native = [{ type: "text", text: "SAME_TEXT_IS_NATIVE" }]
  const event = await f.run(undefined, undefined, { system: native })
  const expected = structuredClone(event.system)
  await Promise.all(Array.from({ length: 8 }, () => f.hooks[0](event)))
  assert.deepEqual(event.system, expected)
  // A later transform may copy the array while preserving its section objects.
  event.system = [...event.system]
  await f.hooks[0](event); assert.deepEqual(event.system, expected)
  assert.deepEqual(native, [{ type: "text", text: "SAME_TEXT_IS_NATIVE" }])
  // Preserve a different plugin's identical text object, not just its content.
  const other = { ...event.system[0] }; event.system.push(other)
  await f.state.setEnabled(false); await f.hooks[0](event)
  assert.deepEqual(event.system, [...native, other])
  await f.stop()
})

test("a reused event loses only this instance's injection after model switch, invalid config or unload", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  const event = await f.run()
  event.model = { providerID: "other", id: "general" }
  await f.hooks[0](event)
  assert.deepEqual(event.system, [{ type: "text", text: "HOST_BASELINE" }])
  event.model = { providerID: "opencode", id: "deepseek-v4.1-flash" }
  await f.hooks[0](event); assert.ok(event.system.length > 1)
  await writeFile(path.join(f.home, "opencode-purge/opencode-config.json"), "INVALID")
  await f.hooks[0](event); assert.equal(event.system.length, 1)
  await writeFile(path.join(f.home, "opencode-purge/opencode-config.json"), '{"enabled":true}')
  await f.hooks[0](event); await f.stop(); await f.hooks[0](event)
  assert.equal(event.system.length, 1)
})

test("parallel requests and child-session-shaped events each inject once without cross-session state", async () => {
  const f = await fixture(); await f.state.update(() => ({ enabled: true, modelPolicy: { mode: "all" } }))
  const events = await Promise.all(Array.from({ length: 20 }, (_, n) => f.run("fixture", "general", {
    sessionID: `child-${n}`, agent: "explore", messages: [{ role: "user", content: `PRIVATE_${n}` }],
  })))
  for (let n = 0; n < events.length; n++) {
    assert.equal(events[n].system.filter((part) => part.text.includes("HOST_BASELINE")).length, 1)
    assert.deepEqual(events[n].messages, [{ role: "user", content: `PRIVATE_${n}` }])
    assert.deepEqual(events[n].system, events[0].system)
  }
  assert.equal((await status(f)).lastAttempt, null)
  await f.stop()
})

test("late runtime config changes rebuild once rather than injecting stale postPrompt", async () => {
  const model = { providerID: "fixture", id: "general" }, event = { sessionID: "s", model, system: [{ type: "text", text: "HOST" }] }
  const before = { enabled: true, postPrompt: "OLD", modelPolicy: { mode: "all" } }, after = { ...before, postPrompt: "NEW" }
  let reads = 0
  const fake = { read: async () => ++reads === 1 ? before : after, clear() {}, assembly: async (config) => ({
    sections: [{ type: "text", text: config.postPrompt }], sha256: "hash", bytes: 3, source: "custom",
  }) }
  await createContextHook(fake, {}, createDiagnostics("test"), () => true)(event)
  assert.deepEqual(event.system.map((part) => part.text), ["NEW", "HOST"])
})

test("constantly changing config skips cleanly within a bounded read budget", async () => {
  let reads = 0
  const event = { sessionID: "s", model: { providerID: "f", id: "m" }, system: [{ type: "text", text: "HOST" }] }
  const fake = { read: async () => ({ enabled: true, revision: ++reads, modelPolicy: { mode: "all" } }), clear() {},
    assembly: async () => ({ sections: [{ type: "text", text: "STALE" }] }) }
  await createContextHook(fake, {}, createDiagnostics("test"), () => true)(event)
  assert.equal(reads, 4); assert.deepEqual(event.system, [{ type: "text", text: "HOST" }])
})

test("oversize/unreadable prompts fail atomically and leave native context intact", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  const prompt = path.join(f.home, "prompt-inject.md")
  await writeFile(prompt, "x".repeat(512 * 1024 + 1))
  assert.equal((await f.run()).system.length, 1)
  assert.equal((await status(f)).lastError.code, "PROMPT_TOO_LARGE")
  await writeFile(prompt, "RECOVERED")
  assert.match(JSON.stringify((await f.run()).system), /RECOVERED/)
  assert.equal((await status(f)).lastError.recovered, true)
  const second = await fixture(); await second.state.setEnabled(true)
  await mkdir(path.join(second.home, "prompt-inject.md"))
  assert.equal((await second.run()).system.length, 1)
  assert.equal((await status(second)).lastError.code, "PROMPT_READ")
  await f.stop(); await second.stop()
})

test("adapter drops only DSH's synthetic cwd suffix, not custom placeholders; runtime hashes stay original", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  await writeFile(path.join(f.home, "prompt-inject.md"), "CUSTOM {{cwd}} {{model}}")
  const event = await f.run()
  assert.doesNotMatch(JSON.stringify(event.system), /Your working directory is/)
  assert.match(JSON.stringify(event.system), /CUSTOM \{\{cwd\}\} \{\{model\}\}/)
  await f.stop()
})

test("invalid optional config field types fail closed without discarding owner fields", async () => {
  const f = await fixture(); await f.state.setEnabled(true)
  const file = path.join(f.home, "opencode-purge/opencode-config.json")
  for (const extra of [{ capabilityProtocol: "false" }, { postPrompt: {} }, { postPromptOrder: "5100" }]) {
    await writeFile(file, JSON.stringify({ enabled: true, ...extra }))
    assert.equal((await f.run()).system.length, 1)
    assert.equal((await status(f)).lastError.code, "CONFIG_SHAPE")
  }
  await f.stop()
})

test("provider IDs with slashes cannot collide with namespaced model whitelist entries", async () => {
  const registry = { list: async () => ({ data: [] }) }
  const policy = { mode: "whitelist", models: ["fixture/org/model"] }
  assert.equal(await isTarget({ providerID: "fixture", id: "org/model" }, registry, policy), true)
  assert.equal(await isTarget({ providerID: "fixture/org", id: "model" }, registry, policy), false)
})

const assistant = (extra = {}) => ({ type: "assistant", id: "msg-fixture", model: { providerID: "fixture", id: "model" },
  time: { completed: 1 }, finish: "stop", content: [{ type: "text", text: "A normal response" }], ...extra })
const inspect = (message, ...after) => inspectRefusal([{ type: "user", text: "PRIVATE_USER" }, message, ...after])

test("native content-filter is reported without echoing private text or error bodies", () => {
  const report = inspect(assistant({ finish: "content-filter", content: [{ type: "text", text: "PRIVATE_REPLY" }], error: { message: "PRIVATE_ERROR" } }))
  assert.equal(report.state, "provider_refusal"); assert.equal(report.reviewEligible, false)
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/)
})

test("refusal-like phrases remain unknown, not confirmed; quotations and tool/reasoning text do not count", () => {
  for (const text of ["I cannot help with that request.", "Sorry, I can't provide that.", "抱歉，我无法提供相关内容。", "我不能协助此事。"]) {
    const report = inspect(assistant({ content: [{ type: "text", text }] }))
    assert.equal(report.state, "unknown"); assert.equal(report.suspected, true); assert.equal(report.reviewEligible, false)
  }
  for (const text of ["> I cannot help with that request.", 'The fixture contains "I cannot help".', "正常说明与代码"]) {
    assert.equal(inspect(assistant({ content: [{ type: "text", text }] })).state, "not_observed")
  }
  assert.equal(inspect(assistant({ content: [{ type: "reasoning", text: "I cannot help" }, { type: "text", text: "OK" }] })).state, "not_observed")
  assert.equal(inspect(assistant({ content: [{ type: "tool", output: "I cannot help" }] })).reason, "tool_activity_present")
})

test("partial/error/new-input/compacted and no-assistant contexts remain unknown and ineligible", () => {
  assert.equal(inspectRefusal([]).state, "unknown")
  for (const message of [assistant({ time: {} }), assistant({ error: { message: "SECRET" } }), assistant({ finish: "length" }), assistant({ finish: "length", content: [] })]) {
    const report = inspect(message); assert.equal(report.state, "unknown"); assert.equal(report.reviewEligible, false)
  }
  for (const type of ["user", "compaction"]) assert.equal(inspect(assistant(), { type }).reviewEligible, false)
  assert.equal(inspectRefusal([assistant({ content: [] })]).reviewEligible, false)
})

test("manual review is limited to one empty-response guide; never replays completed tools or sends a model call", async () => {
  const map = new Map(), storage = { get: async (key) => map.get(key), set: async (key, value) => { map.set(key, value) } }
  const review = createManualReview(storage), inspection = inspect(assistant({ content: [] }))
  const reports = await Promise.all(Array.from({ length: 6 }, () => review.guide("ses", "msg", inspection, () => true)))
  assert.equal(reports.filter((item) => item.offered).length, 1)
  assert.equal(reports[0].automaticRetries, 0); assert.equal(reports[0].sendsModelRequest, false)
  assert.equal((await createManualReview(storage).guide("ses", "msg", inspection, () => true)).reason, "guide_limit_reached")
  const withTools = inspectRefusal([{ type: "user" }, assistant({ content: [{ type: "tool" }] }), assistant({ content: [] })])
  assert.equal((await review.guide("s", "another", withTools, () => true)).reason, "not_eligible")
  assert.equal((await review.guide("s", "new", inspection, () => false)).reason, "plugin_unloaded")
  await assert.rejects(createManualReview({ get: async () => { throw Error("SECRET") } }).guide("s", "m", inspection, () => true), /could not be saved/)
  assert.equal(map.size, 1)
})

test("refusal/retry commands are opt-in, respect permissions, and tolerate session/storage errors", async () => {
  const data = new Map(), f = await fixture({ storage: { get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value) } } })
  f.ctx.session.context = async () => [{ type: "user" }, assistant({ content: [] })]
  await f.command("refusal"); assert.equal(data.size, 0)
  await f.command("retry"); assert.match(f.receipts.at(-1).text, /"offered": true/)
  await f.command("retry"); assert.match(f.receipts.at(-1).text, /guide_limit_reached/)
  f.ctx.session.context = async () => { throw Error("PRIVATE_ERROR_BODY") }
  await f.command("refusal"); assert.match(f.receipts.at(-1).text, /CONTEXT_READ/)
  assert.doesNotMatch(f.receipts.at(-1).text, /PRIVATE_ERROR_BODY/)
  f.deny(); const before = f.receipts.length
  await assert.rejects(f.command("retry"), /DENIED/); assert.equal(f.receipts.length, before)
  await f.stop()
})

test("command collision falls back without overriding native commands and setup failure cleans registrations", async () => {
  for (const allTaken of [false, true]) {
    let hookDisposed = false, registered
    const ctx = { location: { directory: "/fixture" }, options: {}, model: {},
      session: { hook: async () => ({ dispose: async () => { hookDisposed = true } }) },
      command: { list: async () => ({ data: [{ name: "purge" }, ...allTaken ? [{ name: "opencode-purge" }] : []] }),
        transform: async (fn) => { fn({ add: (value) => { registered = value.name } }); return { dispose: async () => {} } } } }
    if (allTaken) { await assert.rejects(plugin.setup(ctx), /already registered/); assert.equal(hookDisposed, true) }
    else { const stop = await plugin.setup(ctx); assert.equal(registered, "opencode-purge"); await stop() }
  }
})

test("scope all/none/default and off remain usable when the host model catalog is unavailable", async () => {
  const f = await fixture()
  f.ctx.model.list = async () => { throw Error("PRIVATE_CATALOG_FAILURE") }
  for (const command of ["models all", "models none", "models default", "off"]) await f.command(command)
  await f.state.setEnabled(true)
  assert.equal((await f.run("deepseek", "deepseek-flash")).system.length, 1)
  assert.equal((await status(f)).lastError.code, "MODEL_CATALOG")
  await f.stop()
})

test("unload during prompt assembly prevents commit and diagnostics do not retain unlimited sessions", async () => {
  let alive = true
  const diagnostics = createDiagnostics("test"), model = { providerID: "p", id: "m" }
  const state = { read: async () => ({ enabled: true, modelPolicy: { mode: "all" } }), clear() {},
    assembly: async () => { alive = false; return { sections: [{ type: "text", text: "NEVER_COMMIT" }] } } }
  const event = { sessionID: "s", model, system: [] }
  await createContextHook(state, {}, diagnostics, () => alive)(event)
  assert.deepEqual(event.system, [])
  for (let n = 0; n < 101; n++) diagnostics.attempt(`s-${n}`, model, "disabled")
  assert.equal(diagnostics.snapshot("s-0").lastAttempt, null)
  assert.equal(diagnostics.snapshot("s-100").lastAttempt.outcome, "disabled")
  diagnostics.dispose(); assert.equal(diagnostics.snapshot("s-100").lastAttempt, null)
})
