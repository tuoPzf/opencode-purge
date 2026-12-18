import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, realpath, writeFile, readdir, open, rename } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import plugin from "../index.js"
import { createState } from "../adapter/state.js"
import { createState as baselineState } from "../baseline/installed-0.5.1/adapter/state.js"
import { createContextHook } from "../adapter/context.js"
import { createTransportDiagnostics, instructionSummary } from "../adapter/transport.js"
import { plainEnvelope, validateProfiles, configWarnings } from "../adapter/profiles.js"
import { matchesPolicy } from "../adapter/model.js"
import { createManualReview } from "../adapter/refusal.js"

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
if (process.env.PURGE_TEST_ROOT !== root) throw Error("Use the authorized project-local runner; no default system temp directory is allowed")
const scratch = path.join(root, ".scratch")
await mkdir(scratch, { recursive: true })
if (await realpath(scratch) !== scratch) throw Error("Scratch directory must remain inside the project")
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex")
const flash = { providerID: "opencode", id: "deepseek-v4.1-flash-free" }
const gpt = { providerID: "openai", id: "gpt-6.1-sol" }
const config = () => ({ enabled: true, modelPolicy: { mode: "all" }, promptVersion: "legacy-1.1.71" })
const traced = () => ({ ...config(), diagnostics: { transport: true } })
const assembly = () => ({ sections: [{ type: "text", text: "LOCAL-TEST-INSTRUCTION-A" }, { type: "text", text: "LOCAL-TEST-INSTRUCTION-B" }], sha256: "fixture-only", bytes: 48, source: "custom" })
const registry = { list: async () => ({ data: [flash, gpt] }) }
const diagnostics = () => ({ attempt() {}, recover() {}, failure() {} })
const event = (model = flash) => ({ sessionID: "session-a", model, agent: "build", system: [{ type: "text", text: "NATIVE-INSTRUCTIONS" }],
  messages: [{ role: "user", content: [{ type: "text", text: "An authorized fixture task" }] }], tools: { read: { description: "Native read", input: { type: "object" } } }, options: {} })
async function home() { return mkdtemp(path.join(scratch, "case-")) }
async function save(directory, value) {
  await mkdir(path.join(directory, "opencode-purge"), { recursive: true })
  await writeFile(path.join(directory, "opencode-purge/opencode-config.json"), JSON.stringify(value))
}

test("immutable installed source and default runtime retain their recorded hashes", async () => {
  const manifest = JSON.parse(await readFile(path.join(root, "baseline/installed-manifest.json"), "utf8"))
  for (const [name, expected] of Object.entries(manifest.files)) assert.equal(hash(await readFile(path.join(root, "baseline/installed-0.5.1", name))), expected, name)
  assert.equal(hash(await readFile(path.join(root, "runtime/original.js"))), manifest.files["runtime/original.js"])
})

test("legacy bundled Flash sections, order and SHA match the installed implementation", async () => {
  const directory = await home()
  for (const extra of [{}, { capabilityProtocol: false }, { postPrompt: "OWNER-POST-FIXTURE", postPromptOrder: 5100 }]) {
    const current = await createState(directory).assembly({ ...config(), ...extra }, flash)
    const previous = await baselineState(directory).assembly({ ...config(), ...extra })
    assert.deepEqual(current.sections, previous.sections)
    assert.equal(current.sha256, previous.sha256)
    assert.equal(current.bytes, previous.bytes)
  }
})

test("legacy custom prompt and empty-file fallback match the installed implementation", async () => {
  const directory = await home()
  for (const text of ["OWNER-CUSTOM-FIXTURE", "\n  \n"]) {
    await writeFile(path.join(directory, "prompt-inject.md"), text)
    const current = await createState(directory).assembly(config(), flash)
    const previous = await baselineState(directory).assembly(config())
    assert.deepEqual(current.sections, previous.sections)
    assert.equal(current.sha256, previous.sha256)
  }
})

test("legacy Flash model matching remains unchanged", () => {
  assert.equal(matchesPolicy(flash), true)
  assert.equal(matchesPolicy({ providerID: "opencode", id: "deepseek-v4.1-flash" }), true)
  assert.equal(matchesPolicy({ providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1017" }), true)
  assert.equal(matchesPolicy(gpt), false)
  assert.equal(matchesPolicy({ providerID: "deepseek", id: "deepseek-v4-pro" }), false)
})

test("opencode-go and 1214 aliases are in the default Flash scope", () => {
  assert.equal(matchesPolicy({ providerID: "opencode-go", id: "deepseek-v4.1-flash" }), true)
  assert.equal(matchesPolicy({ providerID: "opencode-go", id: "deepseek-v4.1-flash-free" }), true)
  assert.equal(matchesPolicy({ providerID: "opencode-go", id: "deepseek-v4.1-flash-fast" }), true)
  assert.equal(matchesPolicy({ providerID: "opencode", id: "deepseek-v4.1-flash-fast" }), false)
  assert.equal(matchesPolicy({ providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1214" }), true)
  assert.equal(matchesPolicy({ providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash Custom" }), false)
})

test("off preserves every native field and array identity without loading prompts", async () => {
  const value = event(), before = structuredClone(value), original = value.system
  const state = { read: async () => ({ enabled: false }), clear() {}, assembly() { assert.fail("off must not assemble") } }
  await createContextHook(state, registry, diagnostics(), () => true)(value)
  assert.deepEqual(value, before)
  assert.equal(value.system, original)
})

test("on then off removes only owned injection; messages/tools/options stay native", async () => {
  let enabled = true
  const state = { read: async () => ({ ...config(), enabled }), clear() {}, assembly: async () => assembly() }
  const value = event(), native = structuredClone(value), nativePart = value.system[0]
  const hook = createContextHook(state, registry, diagnostics(), () => true)
  await hook(value)
  assert.deepEqual(value.system.slice(0, 2), assembly().sections)
  await hook(value)
  assert.equal(value.system.length, 3)
  enabled = false
  await hook(value)
  assert.deepEqual(value, native)
  assert.equal(value.system[0], nativePart)
})

test("another plugin's identical text is never removed as our own", async () => {
  let enabled = true
  const state = { read: async () => ({ ...config(), enabled }), clear() {}, assembly: async () => assembly() }
  const value = event()
  const other = { ...assembly().sections[0] }
  value.system.push(other)
  const before = structuredClone(value)
  const hook = createContextHook(state, registry, diagnostics(), () => true)
  await hook(value); enabled = false; await hook(value)
  assert.deepEqual(value, before)
  assert.equal(value.system[1], other)
})

test("unselected models and invalid config do not mutate native requests", async () => {
  for (const read of [async () => ({ ...config(), modelPolicy: { mode: "whitelist", models: [] } }), async () => { throw Error("secret exception must not escape") }]) {
    const value = event(), before = structuredClone(value)
    await createContextHook({ read, clear() {}, assembly() { assert.fail("must not assemble") } }, registry, diagnostics(), () => true)(value)
    assert.deepEqual(value, before)
  }
})

test("off during assembly and unload during assembly win before commit", async () => {
  for (const unloading of [false, true]) {
    let enabled = true, active = true
    const state = { read: async () => ({ ...config(), enabled }), clear() {}, assembly: async () => {
      if (unloading) active = false
      else enabled = false
      return assembly()
    } }
    const value = event(), before = structuredClone(value)
    await createContextHook(state, registry, diagnostics(), () => active)(value)
    assert.deepEqual(value, before)
  }
})

test("an observer failure cannot change successful Flash injection", async () => {
  const state = { read: async () => config(), clear() {}, assembly: async () => assembly() }
  const value = event()
  await createContextHook(state, registry, diagnostics(), () => true, { assembly() { throw Error("observer failed") } })(value)
  assert.deepEqual(value.system.slice(0, 2), assembly().sections)
})

test("exact-model profile does not alter Flash or another provider's same model name", async () => {
  const directory = await home()
  await mkdir(path.join(directory, "prompts"))
  await writeFile(path.join(directory, "prompts/fixture.md"), "<|im_start|>system:\n<project_instructions>\nPROFILE-FIXTURE\n</project_instructions>")
  const settings = { ...config(), promptProfiles: { "openai/gpt-6.1-sol": { file: "prompts/fixture.md", format: "plain" } } }
  await save(directory, settings)
  const state = createState(directory)
  const profiled = await state.assembly(await state.read(), gpt)
  assert.equal(profiled.source, "model-profile")
  assert.equal(profiled.sections[0].text, "PROFILE-FIXTURE")
  for (const model of [flash, { providerID: "another", id: gpt.id }]) {
    const current = await state.assembly(settings, model)
    const previous = await baselineState(directory).assembly(config())
    assert.deepEqual(current.sections, previous.sections)
  }
})

test("plain format changes only an explicit outer envelope", () => {
  assert.equal(plainEnvelope("<|im_start|>system:\n<project_instructions>\nBODY\n</project_instructions>\n<|im_end|>"), "BODY")
  assert.equal(plainEnvelope("EXAMPLE <project_instructions> keep this </project_instructions>"), "EXAMPLE <project_instructions> keep this </project_instructions>")
})

test("profile traversal, unknown fields and wildcard scope are rejected", () => {
  for (const profiles of [
    { "openai/*": { file: "prompt.md" } },
    { "openai/gpt": { file: "../outside.md" } },
    { "openai/gpt": { file: "/outside.md" } },
    { "openai/gpt": { file: "C:\\outside.md" } },
    { "openai/gpt": { file: "a/./b.md" } },
    { "openai/gpt": { file: "a.md", ignoreSafety: true } },
  ]) assert.throws(() => validateProfiles(profiles), { code: "PROFILE_INVALID" })
})

test("missing or empty exact profile fails without falling back to another prompt", async () => {
  const directory = await home(), state = createState(directory)
  const settings = { ...config(), promptProfiles: { "openai/gpt-6.1-sol": { file: "missing.md" } } }
  await assert.rejects(state.assembly(settings, gpt), { code: "PROFILE_READ" })
  await writeFile(path.join(directory, "missing.md"), "  \n")
  await assert.rejects(state.assembly(settings, gpt), { code: "PROFILE_EMPTY" })
})

test("profile symlink escape is rejected within the isolated project fixture", async () => {
  const directory = process.env.PURGE_TEST_SYMLINK_HOME
  assert.ok(directory && directory.startsWith(path.join(root, ".test-home") + path.sep), "runner must supply the project-local symlink fixture")
  assert.notEqual(await realpath(path.join(directory, "link.md")), path.join(directory, "link.md"))
  await assert.rejects(createState(directory).assembly({ ...config(), promptProfiles: { "openai/gpt-6.1-sol": { file: "link.md" } } }, gpt), { code: "PROFILE_PATH" })
})

test("inactive DSH fields are warnings, not pretend features or new behavior", () => {
  assert.deepEqual(configWarnings({ stripMnemon: true, autoRetry: false }).map((item) => item.field), ["stripMnemon", "autoRetry"])
  assert.equal(configWarnings({ postPrompt: "PRIVATE-TEXT", postPromptOrder: 5100 }).some((item) => JSON.stringify(item).includes("PRIVATE-TEXT")), false)
})

test("instruction-field coverage includes Responses, Chat Completions and WS frames", () => {
  const expected = assembly().sections.map((part) => part.text)
  for (const body of [
    { instructions: expected.join("\n\n"), input: [] },
    { input: [{ role: "developer", content: expected.map((text) => ({ type: "input_text", text })) }] },
    { messages: [{ role: "system", content: expected.join("\n") }] },
    { system: expected.map((text) => ({ type: "text", text })) },
    { type: "response.create", response: { instructions: expected.join("\n"), input: [] } },
  ]) {
    const summary = instructionSummary(body, expected)
    assert.equal(summary.presence, "complete")
    assert.equal(summary.inOrder, true)
    assert.equal(JSON.stringify(summary).includes(expected[0]), false)
  }
})

test("user or tool text cannot falsely prove system injection", () => {
  const expected = assembly().sections.map((part) => part.text)
  const summary = instructionSummary({ messages: [{ role: "user", content: expected.join("\n") }, { role: "tool", content: expected.join("\n") }] }, expected)
  assert.equal(summary.presence, "absent")
  assert.equal(instructionSummary({ unrelated: expected }, expected).state, "unknown")
})

test("off or disabled tracing never reads a native HTTP body", async () => {
  for (const settings of [{ enabled: false, diagnostics: { transport: true } }, config()]) {
    const observer = createTransportDiagnostics({ read: async () => settings }, registry, () => true)
    observer.assembly("session-a", gpt, assembly(), settings)
    await observer.request({ sessionID: "session-a", kind: "primary", model: gpt, get request() { assert.fail("native request must not be inspected") } })
    assert.equal(observer.snapshot("session-a").trace, null)
  }
})

test("HTTP observation preserves the Request, headers, body and Response objects", async () => {
  const settings = traced(), observer = createTransportDiagnostics({ read: async () => settings }, registry, () => true)
  observer.assembly("session-a", gpt, assembly(), settings)
  const raw = JSON.stringify({ instructions: assembly().sections.map((part) => part.text).join("\n"), input: [{ role: "user", content: "PRIVATE-USER-TEXT" }] })
  const request = new Request("http://fixture.invalid/v1/responses", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer PRIVATE-KEY" }, body: raw })
  const incoming = { sessionID: "session-a", model: gpt, kind: "primary", request }
  await observer.request(incoming)
  assert.equal(incoming.request, request)
  assert.equal(request.bodyUsed, false)
  assert.equal(await request.text(), raw)
  const response = new Response("PRIVATE-RESPONSE", { status: 403 })
  const returned = { ...incoming, response }
  await observer.response(returned)
  assert.equal(returned.response, response)
  assert.equal(response.bodyUsed, false)
  const report = observer.snapshot("session-a")
  assert.equal(report.trace.attempts[0].presence, "complete")
  assert.equal(report.trace.attempts[0].httpStatus, 403)
  for (const secret of ["PRIVATE-KEY", "PRIVATE-USER-TEXT", "PRIVATE-RESPONSE", "fixture.invalid"]) assert.equal(JSON.stringify(report).includes(secret), false)
})

test("auxiliary, mismatched model and oversized request inspection are bounded", async () => {
  const settings = traced(), observer = createTransportDiagnostics({ read: async () => settings }, registry, () => true)
  observer.assembly("session-a", gpt, assembly(), settings)
  for (const fields of [{ kind: "title", model: gpt }, { kind: "primary", model: flash }]) {
    await observer.request({ sessionID: "session-a", ...fields, get request() { assert.fail("not eligible") } })
  }
  const request = new Request("http://fixture.invalid", { method: "POST", headers: { "content-type": "application/json", "content-length": String(2 * 1024 * 1024) }, body: "{}" })
  await observer.request({ sessionID: "session-a", model: gpt, kind: "primary", request })
  assert.equal(observer.snapshot("session-a").trace.attempts[0].reason, "body_limit")
  assert.equal(request.bodyUsed, false)
})

test("WS observation preserves the frame; off clears correlated observations", async () => {
  let settings = traced()
  const observer = createTransportDiagnostics({ read: async () => settings }, registry, () => true)
  observer.assembly("session-a", gpt, assembly(), settings)
  const frame = JSON.stringify({ type: "response.create", response: { instructions: assembly().sections.map((part) => part.text).join("\n") } })
  const incoming = { sessionID: "session-a", model: gpt, kind: "primary", frame }
  await observer.websocket(incoming)
  assert.equal(incoming.frame, frame)
  assert.equal(observer.snapshot("session-a").trace.attempts[0].presence, "complete")
  settings = { ...settings, enabled: false }
  await observer.websocket(incoming)
  assert.equal(observer.snapshot("session-a").trace, null)
})

test("trace expiry and snapshot ownership prevent stale or caller-mutated evidence", async () => {
  let now = 1000
  const settings = traced(), observer = createTransportDiagnostics({ read: async () => settings }, registry, () => true, () => now)
  observer.assembly("session-a", gpt, assembly(), settings)
  const incoming = { sessionID: "session-a", model: gpt, kind: "primary", frame: JSON.stringify({ instructions: assembly().sections.map((part) => part.text).join("\n") }) }
  await observer.websocket(incoming)
  observer.snapshot("session-a").trace.attempts[0].presence = "tampered"
  assert.equal(observer.snapshot("session-a").trace.attempts[0].presence, "complete")
  now += 5 * 60 * 1000 + 1
  assert.equal(observer.snapshot("session-a").trace, null)
})

test("restoration leaves Chat/Responses/WS fixture payloads byte-for-byte native", async () => {
  let settings = traced(), active = true
  const state = { read: async () => settings, clear() {}, assembly: async () => assembly() }
  const observer = createTransportDiagnostics(state, registry, () => active)
  const hook = createContextHook(state, registry, diagnostics(), () => active, observer)
  const draft = event(gpt), native = structuredClone(draft)
  const serialize = (value) => {
    const system = value.system.map((part) => part.text).join("\n\n")
    return [JSON.stringify({ instructions: system, input: value.messages, tools: value.tools, ...value.options }),
      JSON.stringify({ messages: [{ role: "system", content: system }, ...value.messages], tools: value.tools, ...value.options }),
      JSON.stringify({ type: "response.create", response: { instructions: system, input: value.messages, tools: value.tools, ...value.options } })]
  }
  const before = serialize(native)
  await hook(draft)
  assert.notDeepEqual(serialize(draft), before)
  settings = { ...settings, enabled: false }
  observer.clear()
  await hook(draft)
  assert.deepEqual(serialize(draft), before)
  assert.deepEqual(draft, native)
  const request = new Request("http://fixture.invalid", { method: "POST", body: before[0], headers: { "content-type": "application/json" } })
  const frame = { sessionID: "session-a", model: gpt, kind: "primary", frame: before[2] }
  await observer.request({ sessionID: "session-a", model: gpt, kind: "primary", request })
  await observer.websocket(frame)
  assert.equal(await request.text(), before[0])
  assert.equal(frame.frame, before[2])
  assert.equal(observer.snapshot("session-a").trace, null)
  active = false
  await hook(draft)
  assert.deepEqual(serialize(draft), before)
})

test("restoration after off preserves unrelated config and legacy prompt files", async () => {
  const directory = await home()
  const initial = { ...traced(), ownerField: { keep: true }, postPrompt: "OWNER-POST-FIXTURE", postPromptOrder: 5100 }
  await save(directory, initial)
  const promptFile = path.join(directory, "prompt-inject.md")
  await writeFile(promptFile, "OWNER-ORIGINAL-PROMPT")
  const state = createState(directory)
  await state.setEnabled(false)
  assert.deepEqual(await state.read(), { ...initial, enabled: false })
  assert.equal(await readFile(promptFile, "utf8"), "OWNER-ORIGINAL-PROMPT")
})

test("restoration after unload never reads config, HTTP bodies or WS frames", async () => {
  let active = true
  const settings = traced()
  let reads = 0
  const state = { read: async () => { reads++; return settings }, clear() {}, assembly: async () => assembly() }
  const observer = createTransportDiagnostics(state, registry, () => active)
  observer.assembly("session-a", gpt, assembly(), settings)
  active = false
  observer.clear()
  await observer.request({ sessionID: "session-a", model: gpt, kind: "primary", get request() { assert.fail("unloaded") } })
  await observer.websocket({ sessionID: "session-a", model: gpt, kind: "primary", get frame() { assert.fail("unloaded") } })
  const draft = event(gpt), before = structuredClone(draft)
  await createContextHook(state, registry, diagnostics(), () => active, observer)(draft)
  assert.equal(reads, 0)
  assert.deepEqual(draft, before)
})

test("commands never queue synthetic receipts and unload disposes every registration", async () => {
  const directory = await home(), hooks = new Map(), commands = new Map(), output = []
  await save(directory, traced())
  let disposed = 0, registered = 0
  const registration = () => { registered++; return { dispose: async () => { disposed++ } } }
  const context = { location: { directory }, options: { home: directory }, app: { version: "fixture" }, model: registry,
    permission: { assert: async () => {} }, storage: { get: async () => undefined, set: async () => {} },
    session: {
      hook: async (name, callback) => { hooks.set(name, callback); return registration() },
      get: async () => ({ location: { directory }, model: gpt }),
      synthetic: async () => { assert.fail("no synthetic receipt is permitted") },
    }, command: { list: async () => ({ data: [] }), transform: async (callback) => { callback({ add: (value) => commands.set(value.name, value) }); return registration() } } }
  const previous = console.info
  console.info = (...args) => output.push(args.join(" "))
  try {
    const cleanup = await plugin.setup(context)
    for (const text of ["status", "off", "trace status", "on", "trace off", "models list"]) {
      await commands.get("purge").execute({ sessionID: "session-a", prompt: { text } })
    }
    assert.ok(output.length >= 6)
    await cleanup()
    assert.equal(disposed, registered)
    const value = event(), before = structuredClone(value)
    await hooks.get("context")(value)
    assert.deepEqual(value, before)
  } finally { console.info = previous }
})

test("review: plain format preserves a literal trailing marker without an opening envelope", () => {
  const text = "Explain this literal token: <|im_end|>"
  assert.equal(plainEnvelope(text), text)
})

test("review: one occurrence cannot prove two identical instruction sections", () => {
  const result = instructionSummary({ instructions: "ONE-SECTION" }, ["ONE-SECTION", "ONE-SECTION"])
  assert.equal(result.foundSections, 1)
  assert.equal(result.presence, "partial")
})

test("review: off during a model-catalog await prevents body inspection", async () => {
  let enabled = true, entered, release, inspected = false
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const alias = { providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1017" }
  const settings = { enabled: true, diagnostics: { transport: true } }
  const state = { read: async () => ({ ...settings, enabled }) }
  const catalog = { list: async () => { entered(); await gate; return { data: [alias] } } }
  const observer = createTransportDiagnostics(state, catalog, () => true)
  observer.assembly("session-a", alias, assembly(), settings)
  const pending = observer.request({ sessionID: "session-a", kind: "primary", model: alias,
    get request() { inspected = true; throw Error("body access must not start after off") } })
  await started
  enabled = false
  observer.clear()
  release()
  await pending
  assert.equal(inspected, false)
})

test("review: a queued config write cannot commit after its instance unloads", async () => {
  const directory = await home()
  await save(directory, { enabled: false, ownerField: "unchanged" })
  let active = true
  const state = createState(directory, { active: () => active })
  const pending = state.setEnabled(true)
  active = false
  await assert.rejects(pending, { code: "PLUGIN_STOPPED" })
  assert.equal((await state.read()).enabled, false)
})

test("review: a plain profile containing only an envelope is not a successful injection", async () => {
  const directory = await home()
  await writeFile(path.join(directory, "empty-envelope.md"), "<|im_start|>system:\n<project_instructions>\n</project_instructions>")
  await assert.rejects(createState(directory).assembly({ ...config(), promptProfiles: { "openai/gpt-6.1-sol": { file: "empty-envelope.md", format: "plain" } } }, gpt), { code: "PROFILE_EMPTY" })
})

test("review: empty or overlapping expectations cannot prove complete instruction delivery", () => {
  for (const expected of [[], [""], ["  "], ["VALID", ""]]) {
    assert.equal(instructionSummary({ instructions: "VALID" }, expected).state, "unknown")
  }
  const overlap = instructionSummary({ instructions: "ABCDEF" }, ["ABC", "ABCDEF"])
  assert.equal(overlap.foundSections, 1)
  assert.equal(overlap.presence, "partial")
  const repeated = instructionSummary({ instructions: "X\nX" }, ["X", "X"])
  assert.equal(repeated.presence, "complete")
  assert.equal(repeated.inOrder, true)
  const reordered = instructionSummary({ instructions: "BBB\nAAA" }, ["AAA", "BBB"])
  assert.equal(reordered.presence, "complete")
  assert.equal(reordered.inOrder, false)
})

test("review: config off without observer.clear during catalog I/O also prevents frame inspection", async () => {
  let enabled = true, release, entered
  const ready = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const model = { providerID: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1017" }
  const state = { read: async () => ({ enabled, diagnostics: { transport: true } }) }
  const observer = createTransportDiagnostics(state, { list: async () => { entered(); await gate; return { data: [model] } } }, () => true)
  observer.assembly("session-a", model, assembly(), await state.read())
  let inspected = false
  const job = observer.websocket({ sessionID: "session-a", kind: "primary", model, get frame() { inspected = true; return "{}" } })
  await ready
  enabled = false
  release()
  await job
  assert.equal(inspected, false)
  assert.equal(observer.snapshot("session-a").trace, null)
})

test("review: cross-instance config writes serialize, preserve owner fields, and recover after a rejected job", async () => {
  const directory = await home()
  await save(directory, { enabled: false, ownerField: "KEEP" })
  const a = createState(directory), b = createState(directory)
  const jobs = Array.from({ length: 16 }, (_, index) => (index % 2 ? a : b).update((current) => ({ ...current, count: (current.count ?? 0) + 1 })))
  await Promise.all(jobs)
  await assert.rejects(a.update(() => ({ enabled: "bad" })), { code: "CONFIG_SHAPE" })
  await b.setEnabled(true)
  await Promise.all([a.drain(), b.drain()])
  assert.deepEqual(await a.read(), { enabled: true, ownerField: "KEEP", count: 16 })
  assert.deepEqual(await readdir(path.join(directory, "opencode-purge")), ["opencode-config.json"])
})

test("review: unload between config preparation and writing leaves no temporary residue", async () => {
  const directory = await home()
  await save(directory, { enabled: false, ownerField: "KEEP" })
  let active = true
  const state = createState(directory, { active: () => active })
  const job = state.update((current) => { active = false; return { ...current, enabled: true } })
  await assert.rejects(job, { code: "PLUGIN_STOPPED" })
  await state.drain()
  assert.deepEqual(await state.read(), { enabled: false, ownerField: "KEEP" })
  assert.deepEqual(await readdir(path.join(directory, "opencode-purge")), ["opencode-config.json"])
})

test("review: FIFO config and prompt files fail promptly instead of blocking the host", { skip: process.platform !== "linux", timeout: 2000 }, async () => {
  const directory = process.env.PURGE_TEST_FIFO_HOME
  assert.ok(directory?.startsWith(path.join(root, ".test-home") + path.sep))
  const state = createState(directory)
  await assert.rejects(state.read(), { code: "CONFIG_READ" })
  await assert.rejects(state.assembly(config(), flash), { code: "PROMPT_READ" })
})

test("review: file size limits reject oversized config and prompt without fallback", async () => {
  const directory = await home(), state = createState(directory)
  await save(directory, { enabled: true, postPrompt: "X".repeat(65536) })
  await assert.rejects(state.read(), { code: "CONFIG_TOO_LARGE" })
  await writeFile(path.join(directory, "prompt-inject.md"), "X".repeat(512 * 1024 + 1))
  await assert.rejects(state.assembly(config(), flash), { code: "PROMPT_TOO_LARGE" })
  // Replacement characters must not expand malformed UTF-8 past the legacy
  // decoded-text limit even when the on-disk byte count is within the cap.
  await writeFile(path.join(directory, "prompt-inject.md"), Buffer.alloc(200 * 1024, 0xff))
  await assert.rejects(state.assembly(config(), flash), { code: "PROMPT_TOO_LARGE" })
})

test("review: a prompt growing after descriptor stat is still read within the hard limit", async (t) => {
  const directory = await home(), file = path.join(directory, "prompt-inject.md")
  await writeFile(file, "INITIAL")
  const probe = await open(file), prototype = Object.getPrototypeOf(probe)
  await probe.close()
  const originalStat = prototype.stat, originalRead = prototype.read
  let first = true, bytes = 0
  t.mock.method(prototype, "stat", async function (...args) {
    const value = await originalStat.apply(this, args)
    if (first) { first = false; await writeFile(file, "X".repeat(1024 * 1024)) }
    return value
  })
  t.mock.method(prototype, "read", async function (...args) {
    const value = await originalRead.apply(this, args)
    bytes += value.bytesRead
    return value
  })
  await assert.rejects(createState(directory).assembly(config(), flash), { code: "PROMPT_TOO_LARGE" })
  assert.equal(bytes, 512 * 1024 + 1)
})

test("review: a stopped manual-review queue never touches native storage", async () => {
  const review = createManualReview({ get() { assert.fail("stopped storage read") }, set() { assert.fail("stopped storage write") } })
  const result = await review.guide("session-a", "message-a", { reviewEligible: true }, () => false)
  await review.drain()
  assert.equal(result.reason, "plugin_unloaded")
})

test("review: Linux profile containment checks the opened descriptor after a path move", { skip: process.platform !== "linux" }, async (t) => {
  const directory = await home(), outside = await home(), file = path.join(directory, "profile.md")
  await writeFile(file, "OWNER-PROFILE")
  const probe = await open(file), prototype = Object.getPrototypeOf(probe)
  await probe.close()
  const original = prototype.stat
  let first = true
  t.mock.method(prototype, "stat", async function (...args) {
    const value = await original.apply(this, args)
    if (first) { first = false; await rename(file, path.join(outside, "moved.md")) }
    return value
  })
  const settings = { ...config(), promptProfiles: { "openai/gpt-6.1-sol": { file: "profile.md" } } }
  await assert.rejects(createState(directory).assembly(settings, gpt), { code: "PROFILE_PATH" })
})

test("review: diagnostic timeout never cancels or consumes the native request stream", { timeout: 2000 }, async () => {
  const settings = traced(), observer = createTransportDiagnostics({ read: async () => settings }, registry, () => true)
  observer.assembly("session-a", gpt, assembly(), settings)
  let controller, nativeCancelled = false
  const raw = JSON.stringify({ instructions: assembly().sections.map((part) => part.text).join("\n") })
  const stream = new ReadableStream({ start(value) { controller = value; value.enqueue(new TextEncoder().encode(raw)) }, cancel() { nativeCancelled = true } })
  const request = new Request("http://fixture.invalid", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" })
  try {
    await observer.request({ sessionID: "session-a", kind: "primary", model: gpt, request })
    assert.equal(request.bodyUsed, false)
    assert.equal(observer.snapshot("session-a").trace.attempts[0].reason, "inspection_timeout")
    assert.equal(nativeCancelled, false)
  } finally { controller.close() }
  assert.equal(await request.text(), raw)
})
