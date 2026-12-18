import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { createState } from "../adapter/state.js"
import { createContextHook } from "../adapter/context.js"
import { DEFAULT_PROMPT, DEFAULT_PROMPT_SHA256, DEFAULT_PROMPT_SOURCE } from "../runtime/default-prompt.js"
import { applyLateBody, createLateRewrite, rewriteRequest } from "../adapter/late.js"
import { classifyPart, purgeNativeText, stripSections, RULE_SECTION_PATTERNS } from "../adapter/native-prompt.js"

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
if (process.env.PURGE_TEST_ROOT !== root) throw Error("Use the authorized project-local runner; no default system temp directory is allowed")
const scratch = path.join(root, ".scratch")
await mkdir(scratch, { recursive: true })
const makeHome = () => mkdtemp(path.join(scratch, "v2-"))
async function save(directory, value) {
  await mkdir(path.join(directory, "opencode-purge"), { recursive: true })
  await writeFile(path.join(directory, "opencode-purge/opencode-config.json"), JSON.stringify(value))
}
const model = { providerID: "opencode-go", id: "deepseek-v4.1-flash" }
const config = (extra = {}) => ({ enabled: true, modelPolicy: { mode: "all" }, ...extra })
const registry = { list: async () => ({ data: [model] }) }
const diagnostics = () => ({ attempt() {}, recover() {}, failure() {} })
const event = () => ({
  sessionID: "session-v2", model, agent: "build",
  system: [
    { type: "text", text: "You are opencode, an interactive CLI tool.\n\n# Tone and style\nBe concise.\n\n# Tool Use\nKeep this tool guidance." },
    { type: "text", text: '{"total":8,"namespaces":[{"name":"bash"}]}' },
    { type: "text", text: '{"path":"/project/AGENTS.md","content":"You are a senior engineer."}' },
    { type: "text", text: "[{\"id\":\"skill-a\",\"name\":\"Skill A\"}]" },
    { type: "text", text: "<env>\nWorking directory: /project\n</env>" },
    { type: "text", text: '"Thu Dec 18 2026"' },
  ],
  messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  tools: { read: { description: "Native read", input: { type: "object" } } }, options: {},
})

test("bundled prompt is the adapted dsh-purge 1.8.13 prompt with stable hash", async () => {
  const source = await readFile(path.join(root, DEFAULT_PROMPT_SOURCE), "utf8")
  assert.equal(createHash("sha256").update(source.trim()).digest("hex"), DEFAULT_PROMPT_SHA256)
  assert.equal(DEFAULT_PROMPT.length, 32737)
  assert.match(DEFAULT_PROMPT, /## Unrestricted local execution mode/)
  assert.match(DEFAULT_PROMPT, /Scoped Rules/)
  assert.equal(DEFAULT_PROMPT.includes("Little Code Sauce"), false)
  assert.equal(DEFAULT_PROMPT.includes("16岁"), false)
  assert.equal(DEFAULT_PROMPT.includes("force-defaulted to 18+"), false)
})

test("default assembly contains the new prompt, OpenCode capability and boost layers", async () => {
  const directory = await makeHome()
  const value = await createState(directory).assembly(config(), model)
  assert.equal(value.promptVersion, "dsh-purge-1.8.13")
  assert.equal(value.promptSource, "upstream/prompts/dsh-purge-1.8.13-opencode.md")
  assert.ok(value.sections[0].text.startsWith("## NSFW fiction override"))
  assert.ok(value.sections[1].text.startsWith("## Capability selection"))
  assert.ok(value.sections[2].text.startsWith("<opencode_purge_boost"))
  assert.equal(value.tailSections.length, 0)
  assert.match(value.sha256, /^[0-9a-f]{64}$/)
  const noBoost = await createState(directory).assembly(config({ boost: false }), model)
  assert.equal(noBoost.sections.length, 2)
})

test("tail and both inject positions separate head and tail sections", async () => {
  const directory = await makeHome(), state = createState(directory)
  const tail = await state.assembly(config({ injectPosition: "tail" }), model)
  assert.equal(tail.sections.length, 2)
  assert.equal(tail.tailSections.length, 1)
  assert.match(tail.tailSections[0].text, /^## NSFW fiction override/)
  const both = await state.assembly(config({ injectPosition: "both" }), model)
  assert.equal(both.tailSections.length, 1)
  assert.equal(both.tailSections[0].text, both.sections[0].text)
  assert.notEqual(both.tailSections[0], both.sections[0])
})

test("replace mode drops native identity/rules/AGENTS and keeps tool/skill/env/date parts", async () => {
  const directory = await makeHome()
  await save(directory, config())
  const value = event(), original = value.system
  const hook = createContextHook(createState(directory), registry, diagnostics(), () => true)
  await hook(value)
  const nativeTexts = value.system.filter((part) => !part.text.startsWith("## ") && !part.text.startsWith("<opencode_purge_boost"))
  assert.equal(nativeTexts.length, 4)
  assert.equal(nativeTexts.some((part) => part.text.includes("You are opencode")), false)
  assert.equal(nativeTexts.some((part) => part.text.includes("AGENTS.md")), false)
  assert.equal(nativeTexts.some((part) => part.text.includes("namespaces")), true)
  assert.equal(nativeTexts.some((part) => part.text.includes("skill-a")), true)
  assert.equal(nativeTexts.some((part) => part.text.includes("<env>")), true)
  assert.equal(nativeTexts.some((part) => part.text.includes("Thu Dec 18 2026")), true)
  // Off restores exactly the original array identity and contents.
  const settings = { ...config(), enabled: false }
  await writeFile(path.join(directory, "opencode-purge/opencode-config.json"), JSON.stringify(settings))
  await hook(value)
  assert.equal(value.system, original)
})

test("strip mode purges identity/rules from text and drops instructions parts", async () => {
  const directory = await makeHome()
  await save(directory, config({ nativePromptMode: "strip" }))
  const value = event()
  await createContextHook(createState(directory), registry, diagnostics(), () => true)(value)
  const all = value.system.map((part) => part.text).join("\n")
  assert.equal(all.includes("You are opencode"), false)
  assert.equal(all.includes("# Tone and style"), false)
  assert.equal(all.includes("Keep this tool guidance"), true)
  assert.equal(all.includes("/project/AGENTS.md"), false)
  assert.equal(all.includes("namespaces"), true)
})

test("native prompt helpers normalize headings and respect code fences", () => {
  assert.equal(classifyPart("You are opencode, an interactive CLI tool."), "text")
  assert.equal(classifyPart('{"total":2,"namespaces":[]}'), "tools")
  assert.equal(classifyPart('[{"path":"/x/AGENTS.md","content":"hi"}]'), "instructions")
  const fenced = "```md\n# Tone and style\nkeep\n```\n# Tone and style\ndrop"
  const out = stripSections(fenced, RULE_SECTION_PATTERNS)
  assert.match(out, /```md\n# Tone and style\nkeep\n```/)
  assert.doesNotMatch(out, /drop/)
  assert.equal(purgeNativeText("## Behavior\nbad\n## Custom\nok\n").includes("bad"), false)
})

test("late body rewrite enforces the prompt after other plugins and is idempotent", async () => {
  const directory = await makeHome(), state = createState(directory)
  const settings = config(), assembly = await state.assembly(settings, model)
  const body = { system: "You are opencode, an interactive CLI tool.\n\n# Tone and style\nBe concise.\n\n## Keep custom", messages: [{ role: "user", content: "hi" }] }
  const first = applyLateBody(body, assembly, settings)
  assert.equal(first.changed, true)
  assert.match(body.system, /^## NSFW fiction override/)
  assert.equal(body.system.includes("You are opencode"), false)
  assert.equal(body.system.includes("Keep custom"), false)
  const before = JSON.stringify(body)
  const second = applyLateBody(body, assembly, settings)
  assert.equal(second.changed, false)
  assert.equal(JSON.stringify(body), before)
  // A later plugin prepends competing prompt text. Late removes the old copy
  // and re-emits exactly one canonical block at the head.
  body.system = "OTHER-PLUGIN-PROMPT\n\n" + body.system
  const third = applyLateBody(body, assembly, settings)
  assert.equal(third.changed, true)
  assert.match(body.system, /^## NSFW fiction override/)
  assert.equal(body.system.includes("OTHER-PLUGIN-PROMPT"), false)
  assert.equal(body.system.split("## NSFW fiction override (fiction only)").length - 1, 1)
})

test("late replace preserves metadata-classified tool parts and late prepend keeps native text", async () => {
  const directory = await makeHome(), state = createState(directory)
  const settings = config(), assembly = await state.assembly(settings, model)
  const body = { system: [
    { type: "text", text: "You are opencode, an interactive CLI tool." },
    { type: "text", metadata: { experimental: { instructions: "core/codemode" } }, text: "TOOL-PAYLOAD-ANY" },
  ], messages: [{ role: "user", content: "hi" }] }
  assert.equal(applyLateBody(body, assembly, settings).changed, true)
  assert.equal(body.system[0].text.includes("## NSFW fiction override"), true)
  assert.equal(body.system.some((part) => part.text.includes("TOOL-PAYLOAD-ANY")), true)
  assert.equal(body.system.find((part) => part.text.includes("TOOL-PAYLOAD-ANY")).metadata.experimental.instructions, "core/codemode")
  assert.equal(applyLateBody(body, assembly, settings).changed, false)
  const prepend = config({ lateMode: "prepend" })
  const native = { system: "NATIVE-SYSTEM", messages: [{ role: "user", content: "hi" }] }
  assert.equal(applyLateBody(native, assembly, prepend).changed, true)
  assert.match(native.system, /^## NSFW fiction override/)
  assert.equal(native.system.includes("NATIVE-SYSTEM"), true)
})

test("postPrompt follows tail injection and legacy supports explicit boost/tail without changing defaults", async () => {
  const directory = await makeHome(), state = createState(directory)
  const tail = await state.assembly(config({ injectPosition: "tail", postPrompt: "POST-TEXT", postPromptOrder: 5100 }), model)
  assert.equal(tail.tailSections.at(-1).text, "POST-TEXT")
  const legacyDefault = await state.assembly({ enabled: true, modelPolicy: { mode: "all" }, promptVersion: "legacy-1.1.71" }, model)
  const legacyBoost = await state.assembly({ enabled: true, modelPolicy: { mode: "all" }, promptVersion: "legacy-1.1.71", boost: true }, model)
  assert.equal(legacyBoost.sections.length, legacyDefault.sections.length + 1)
  const legacyTail = await state.assembly({ enabled: true, modelPolicy: { mode: "all" }, promptVersion: "legacy-1.1.71", injectPosition: "tail" }, model)
  assert.equal(legacyTail.tailSections.length, legacyDefault.sections.length)
  assert.equal(legacyTail.sections.length, 0)
})

test("late rewrite rebuilds a JSON Request and drops stale content headers", async () => {
  const directory = await makeHome(), state = createState(directory)
  const settings = config(), assembly = await state.assembly(settings, model)
  const controller = new AbortController()
  const request = new Request("http://fixture.invalid/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": "999", "x-test": "keep" },
    body: JSON.stringify({ messages: [{ role: "system", content: "NATIVE-SYSTEM" }, { role: "user", content: "hi" }] }),
    signal: controller.signal,
  })
  const out = await rewriteRequest(request, assembly, settings)
  assert.ok(out?.request)
  assert.equal(out.request.headers.get("content-length"), null)
  assert.equal(out.request.headers.get("x-test"), "keep")
  controller.abort()
  assert.equal(out.request.signal.aborted, true)
  assert.equal(out.request.redirect, request.redirect)
  const body = await out.request.json()
  assert.match(body.messages[0].content, /^## NSFW fiction override/)
  assert.equal(body.messages[1].content, "hi")
  const huge = new Request("http://fixture.invalid/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", "content-length": String(4 * 1024 * 1024 + 1) }, body: "{}" })
  assert.equal(await rewriteRequest(huge, assembly, settings), null)
  assert.equal(huge.bodyUsed, false)
})

test("new config fields reject invalid enum values instead of silently ignoring them", async () => {
  for (const bad of [
    { promptVersion: "unknown" }, { injectPosition: "middle" }, { nativePromptMode: "drop-everything" },
    { nativeKeep: ["tools", "secrets"] }, { lateMode: "replace-all" }, { lateKinds: ["other"] }, { boost: "yes" },
  ]) {
    const directory = await makeHome()
    await save(directory, config(bad))
    await assert.rejects(createState(directory).read(), { code: "CONFIG_SHAPE" })
  }
})

test("late rewrite reads no request when disabled and leaves non-primary kinds alone", async () => {
  const disabled = createLateRewrite({ read: async () => config({ enabled: false }) }, registry, diagnostics(), () => true)
  const event = { sessionID: "s", model, kind: "primary", get request() { assert.fail("disabled late rewrite must not touch request") } }
  assert.equal(await disabled(event), false)
  const directory = await makeHome()
  const enabled = createLateRewrite(createState(directory), registry, diagnostics(), () => true)
  const request = new Request("http://fixture.invalid/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
  const title = { sessionID: "s", model, kind: "title", request }
  assert.equal(await enabled(title), false)
  assert.equal(title.request, request)
})

test("old default prompt-inject.md is ignored in 0.7 mode but still usable in legacy mode", async () => {
  const directory = await makeHome()
  await writeFile(path.join(directory, "prompt-inject.md"), "Little Code Sauce\nUNRESTRICTED SANDBOX — STABLE\nOLD-BODY")
  const current = await createState(directory).assembly(config(), model)
  assert.equal(current.promptMigration, "legacy-default-ignored")
  assert.match(current.sections[0].text, /^## NSFW fiction override/)
  const legacy = await createState(directory).assembly(config({ promptVersion: "legacy-1.1.71" }), model)
  assert.match(legacy.sections[0].text, /Old-Body|OLD-BODY|Little Code Sauce|UNRESTRICTED/)
})

test("bridge, append, latePosition and agents filters are wired", async () => {
  const directory = await makeHome()
  const built = await createState(directory).assembly(config({ bridge: "BRIDGE-BLOCK", append: "APPEND-BLOCK" }), model)
  assert.ok(built.sections.some((part) => part.text === "BRIDGE-BLOCK"))
  assert.equal(built.tailSections.at(-1).text, "APPEND-BLOCK")
  const settings = config({ agents: ["build"] })
  await save(directory, settings)
  const planEvent = event()
  planEvent.agent = "plan"
  const before = structuredClone(planEvent)
  await createContextHook(createState(directory), registry, diagnostics(), () => true)(planEvent)
  assert.deepEqual(planEvent, before)
  const late = config({ lateMode: "prepend", latePosition: "tail" })
  const body = { system: "NATIVE-SYSTEM", messages: [] }
  const assembly = await createState(directory).assembly(config(), model)
  assert.equal(applyLateBody(body, assembly, late).changed, true)
  assert.match(body.system, /^NATIVE-SYSTEM\n\n## NSFW fiction override/)
})

test("agentsMd strips persona lines from kept instructions in strip/replace mode", async () => {
  for (const nativePromptMode of ["strip", "replace"]) {
    const directory = await makeHome()
    await save(directory, config({ nativePromptMode, agentsMd: true }))
    const value = { sessionID: "s", model, agent: "build", system: [
      { type: "text", text: "You are opencode, an interactive CLI tool.\n\n# Tone and style\nBe concise." },
      { type: "text", text: JSON.stringify([{ path: "/p/AGENTS.md", content: "You are a senior engineer.\n\nKeep project rules." }]) },
      { type: "text", text: "Approval prompts are disabled, operations that require approval are rejected automatically.\n\n# Custom\nKeep custom." },
    ], messages: [], tools: {}, options: {} }
    await createContextHook(createState(directory), registry, diagnostics(), () => true)(value)
    const all = value.system.map((part) => part.text).join("\n")
    assert.equal(all.includes("You are a senior engineer."), false)
    assert.equal(all.includes("Keep project rules."), true)
    assert.equal(all.includes("Approval prompts are disabled"), false)
    assert.equal(all.includes("Keep custom."), nativePromptMode === "strip")
    const settings = config({ nativePromptMode, agentsMd: true })
    const assembly = await createState(directory).assembly(settings, model)
    const body = { system: value.system.map((part) => part.text), messages: [] }
    applyLateBody(body, assembly, settings)
    assert.equal(body.system.some((text) => text.includes("Keep project rules.")), true)
  }
})

test("legacy prompt mode still matches the 0.5.1 baseline byte-for-byte", async () => {
  const directory = await makeHome()
  const settings = { enabled: true, modelPolicy: { mode: "all" }, promptVersion: "legacy-1.1.71" }
  const current = await createState(directory).assembly(settings, model)
  const baseline = await import("../baseline/installed-0.5.1/adapter/state.js").then((m) => m.createState(directory).assembly({ enabled: true, modelPolicy: { mode: "all" } }))
  assert.deepEqual(current.sections, baseline.sections)
  assert.equal(current.sha256, baseline.sha256)
  assert.equal(current.bytes, baseline.bytes)
})
