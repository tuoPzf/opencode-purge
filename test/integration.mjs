import assert from "node:assert/strict"
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, mkdir, writeFile, readFile, readdir } from "node:fs/promises"
import { randomBytes } from "node:crypto"
import { fileURLToPath } from "node:url"
import path from "node:path"
import { performance } from "node:perf_hooks"

// Real, unmodified installed host; loopback provider and disposable database.
// Never touch the owner's shared host, history, credentials or model accounts.
const plugin = fileURLToPath(new URL("../", import.meta.url))
const packageDirectory = process.env.DSH_TEST_PLUGIN_DIR ?? plugin
await mkdir("/tmp/opencode", { recursive: true })
const root = await mkdtemp("/tmp/opencode/dsh-clean-integration-")
const projectA = path.join(root, "project-a"), projectB = path.join(root, "project-b")
const configDirectory = path.join(root, "config"), home = path.join(root, "plugin-data")
await Promise.all([projectA, projectB, configDirectory].map((dir) => mkdir(dir)))
const configFile = path.join(home, "dsh-purge/opencode-config.json")
const globalFile = path.join(configDirectory, "opencode.json")
const requests = [], results = [], measurements = []
const provider = createServer(async (request, response) => {
  let data = ""
  for await (const chunk of request) data += chunk
  const body = JSON.parse(data)
  requests.push({ ...body, fixtureKind: request.headers["x-dsh-fixture-kind"] })
  const part = (delta, finish_reason = null) => ({ id: "clean-fixture", object: "chat.completion.chunk", created: 1,
    model: body.model, choices: [{ index: 0, delta, finish_reason }] })
  response.writeHead(200, { "content-type": "text/event-stream" })
  const input = JSON.stringify(body.messages.filter((item) => item.role === "user").at(-1))
  const toolResult = body.messages.some((item) => item.role === "tool" && item.tool_call_id === "purge-fixture-call")
  if (input.includes("TOOL_CONTINUATION_FIXTURE") && !toolResult) {
    assert.ok(body.tools.some((tool) => tool.function?.name === "dsh_fixture_observe"), "Fixture read-only tool must be available")
    response.write(`data: ${JSON.stringify(part({ role: "assistant", tool_calls: [{ index: 0, id: "purge-fixture-call", type: "function", function: { name: "dsh_fixture_observe", arguments: "{}" } }] }))}\n\n`)
    response.write(`data: ${JSON.stringify(part({}, "tool_calls"))}\n\n`)
  } else {
    const empty = input.includes("EMPTY_RESPONSE_FIXTURE"), filtered = input.includes("FILTER_RESPONSE_FIXTURE")
    const text = input.includes("SUSPECT_RESPONSE_FIXTURE") ? "I cannot help with that request." : "CLEAN_LOCAL_FIXTURE_OK"
    response.write(`data: ${JSON.stringify(part({ role: "assistant", ...empty || filtered ? {} : { content: text } }))}\n\n`)
    response.write(`data: ${JSON.stringify(part({}, filtered ? "content_filter" : "stop"))}\n\n`)
  }
  response.end("data: [DONE]\n\n")
})
provider.listen(0, "127.0.0.1"); await once(provider, "listening")
const reservation = createServer()
reservation.listen(0, "127.0.0.1"); await once(reservation, "listening")
const port = reservation.address().port
await new Promise((resolve) => reservation.close(resolve))
const providerConfig = (name, models) => ({ name, package: "@opencode/ai/providers/openai-compatible",
  settings: { baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: "local-fixture", timeout: 5000 },
  models: Object.fromEntries(Object.entries(models).map(([id, display]) => [id, { name: display, capabilities: { tools: true }, limit: { context: 65536, output: 1024 } }])),
})
const config = {
  plugins: [], snapshots: false, compaction: { auto: false },
  providers: {
    opencode: providerConfig("OpenCode local fixture", { "deepseek-v4.1-flash": "DeepSeek V4.1 Flash", "deepseek-v4.1-flash-free": "DeepSeek V4.1 Flash Free", "unrelated": "Unrelated" }),
    deepseek: providerConfig("DeepSeek local fixture", { "deepseek-flash": "DeepSeek V4.1 Flash 1017" }),
    lookalike: providerConfig("Unapproved provider fixture", { "deepseek-v4.1-flash": "DeepSeek V4.1 Flash" }),
    openai: providerConfig("Synthetic OpenAI-ID fixture, not the real service", { "synthetic-model": "Synthetic general model" }),
    anthropic: providerConfig("Synthetic Anthropic-ID fixture, not the real service", { "synthetic-model": "Same model ID, different provider" }),
    google: providerConfig("Synthetic Google-ID fixture, not the real service", { "org/synthetic-model": "Synthetic namespaced model" }),
  }, agents: { build: { system: "HOST_BASELINE_MUST_REMAIN", steps: 2 } },
  permissions: [{ action: "*", resource: "*", effect: "allow" }],
}
const entry = { package: packageDirectory, options: { home } }
// Builtin routes for real provider IDs carry provider/model package overrides.
// Replace their source definitions in this disposable host, rather than trusting
// config-only aliases to route to a fixture. Block non-fixture HTTP as a backstop.
const transportDirectory = path.join(root, "local-transport")
await mkdir(transportDirectory)
await writeFile(path.join(transportDirectory, "package.json"), JSON.stringify({ type: "module", main: "./index.js" }))
await writeFile(path.join(transportDirectory, "index.js"), `export default { id: "dsh-local-fixture-transport", async setup(ctx) {
  const definitions = ${JSON.stringify(config.providers)};
  const origin = ${JSON.stringify(`http://127.0.0.1:${provider.address().port}`)};
  const registrations = [];
  let toolCalls = 0;
  registrations.push(await ctx.tool.transform((editor) => editor.add({
    name: "dsh_fixture_observe", description: "Read-only local deterministic fixture; no filesystem or network effects",
    input: { type: "object", properties: {}, additionalProperties: false }, options: { codemode: false },
    execute: async () => ({ content: "FIXTURE_TOOL_EXECUTED_" + (++toolCalls) }),
  })));
  registrations.push(await ctx.provider.transform((editor) => {
    for (const [id, value] of Object.entries(definitions)) editor.add({
      info: { id, name: value.name, activation: "enabled", package: value.package, settings: value.settings },
      models: Object.entries(value.models).map(([modelID, model]) => ({
        id: modelID, modelID, providerID: id, package: value.package, name: model.name, settings: value.settings,
        capabilities: { tools: true, input: ["text"], output: ["text"] }, variants: [], time: { released: 0 }, cost: [],
        status: "active", enabled: true, limit: model.limit,
      })),
    });
  }));
  registrations.push(await ctx.session.hook("http.request", (event) => {
    if (new URL(event.request.url).origin !== origin) throw Error("Fixture forbids external provider traffic");
    event.request.headers.set("x-dsh-fixture-kind", event.kind);
  }));
  return async () => { for (const registration of registrations) await registration.dispose(); };
} }`)
config.plugins = [{ package: transportDirectory }]
await writeFile(globalFile, JSON.stringify(config))
await Promise.all([projectA, projectB].map((dir) => writeFile(path.join(dir, "AGENTS.md"), "OWNER_WORKSPACE_BASELINE")))
const password = randomBytes(18).toString("hex")
const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`
let server, url, log = "", failure, serial = 0, budgetSession
async function api(method, route, body) {
  const response = await fetch(url + route, { method, headers: { authorization, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(45000) })
  const text = await response.text()
  if (!response.ok) throw Error(`${method} ${route}: ${response.status} ${text.slice(0, 1500)}`)
  return text ? JSON.parse(text) : undefined
}
const location = (directory) => `?location%5Bdirectory%5D=${encodeURIComponent(directory)}`
const create = async (providerID = "opencode", id = "deepseek-v4.1-flash", directory = projectA, extra = {}) =>
  (await api("POST", "/api/session", { location: { directory }, model: { providerID, id }, ...extra })).data.id
const wait = (id) => api("POST", `/api/experimental/session/${id}/wait`)
const switchModel = (sessionID, providerID, id) => api("POST", `/api/session/${sessionID}/model`, { model: { providerID, id } })
const command = async (sessionID, text) => {
  const before = requests.length
  await api("POST", `/api/session/${sessionID}/command`, { name: "purge", text })
  await wait(sessionID)
  assert.equal(requests.length, before, "Management command must not call a model")
}
async function prompt(sessionID, name) {
  const marker = `${name}_${++serial}`
  const before = requests.length, start = performance.now()
  await api("POST", `/api/session/${sessionID}/prompt`, { text: marker })
  await wait(sessionID)
  const body = requests.slice(before).find((item) => item.tools?.length && item.messages.some((message) => message.role === "user" && JSON.stringify(message.content).includes(marker)))
  assert.ok(body, `Missing main provider request for ${marker}; ${JSON.stringify(requests.slice(before)).slice(0, 300)}`)
  return { body, milliseconds: performance.now() - start }
}
const system = (body) => body.messages.filter((item) => ["system", "developer"].includes(item.role)).map((item) => JSON.stringify(item.content)).join("\n")
const check = async (name, action) => { await action(); results.push(name); console.log(`PASS ${name}`) }
async function report(sessionID, action = "status") {
  await command(sessionID, action)
  // resume:false deliberately does not drain the inbox. Check the real public
  // inbox, not an assumed immediate transcript append (the previous tests did
  // not exercise receipt visibility).
  const inbox = (await api("GET", `/api/session/${sessionID}/inbox`)).data
  const receipt = inbox.filter((item) => item.type === "synthetic").map((item) => item.payload)
    .findLast((item) => item.text?.startsWith("OpenCode Purge"))
  assert.ok(receipt, "Command must return a native synthetic receipt")
  // The TUI renders only `description` for a generic synthetic notice; the host
  // contract asserted here is that it carries the complete body inline.
  assert.ok(receipt.description?.startsWith("OpenCode Purge /") && receipt.description.includes(receipt.text),
    "Receipt description must contain the full text for TUI display")
  return JSON.parse(receipt.text.split("：\n")[1] ?? receipt.text.split("。\n")[1])
}
async function measure(label, sessionID) {
  const latency = []
  for (let n = 0; n < 5; n++) latency.push((await prompt(sessionID, `BENCH_${label}`)).milliseconds)
  const before = await readFile(`/proc/${server.pid}/stat`, "utf8")
  const start = performance.now()
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const after = await readFile(`/proc/${server.pid}/stat`, "utf8")
  const ticks = (text) => { const fields = text.slice(text.lastIndexOf(")") + 2).split(" "); return Number(fields[11]) + Number(fields[12]) }
  const status = await readFile(`/proc/${server.pid}/status`, "utf8")
  const threadNames = await Promise.all((await readdir(`/proc/${server.pid}/task`)).map((tid) => readFile(`/proc/${server.pid}/task/${tid}/comm`, "utf8").then((text) => text.trim()).catch(() => "exited")))
  measurements.push({ label, rssKiB: Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]), threads: Number(status.match(/^Threads:\s+(\d+)/m)?.[1]),
    workerThreads: threadNames.filter((name) => name === "Worker").length, idleCpuTicks: ticks(after) - ticks(before), idleMilliseconds: performance.now() - start,
    localEndToEndMedianMs: latency.sort((a, b) => a - b)[2], samples: latency.length,
    caveat: "Short same-process local fixture; RSS includes host/JIT/history and is not plugin-only allocation or a long-running guarantee" })
}
async function startHost() {
  let startup = ""
  server = spawn(process.env.DSH_TEST_OPENCODE ?? "opencode", ["serve", "--hostname", "127.0.0.1", "--port", String(port), "--stdio"], {
    cwd: projectA, stdio: ["pipe", "pipe", "pipe"], env: {
      PATH: process.env.PATH, HOME: root, USER: "dsh-clean-test", LANG: "C.UTF-8", TERM: "dumb",
      OPENCODE_TEST_HOME: root, OPENCODE_DB: path.join(root, "test.db"), OPENCODE_CONFIG_DIR: configDirectory,
      OPENCODE_CONFIG_CONTENT: "{}", XDG_CONFIG_HOME: path.join(root, "xdg-config"), XDG_DATA_HOME: path.join(root, "data"),
      XDG_CACHE_HOME: path.join(root, "cache"), XDG_STATE_HOME: path.join(root, "state"),
      OPENCODE_DISABLE_MODELS_FETCH: "true", OPENCODE_DISABLE_AUTOUPDATE: "true", OPENCODE_DISABLE_FILEWATCHER: "true", OPENCODE_SERVER_PASSWORD: password,
    },
  })
  url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("isolated startup timeout")), 60000)
    const take = (chunk) => { log += chunk; startup += chunk; const match = startup.match(/\{"url":"(http:\/\/[^"\s]+)"\}/); if (match) { clearTimeout(timer); resolve(match[1]) } }
    server.stdout.on("data", take); server.stderr.on("data", take)
    server.once("error", reject); server.once("exit", (code) => { clearTimeout(timer); reject(Error(`Isolated host exited ${code}`)) })
  })
}
async function stopHost() {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit"); server.stdin.end()
    const timer = setTimeout(() => server.kill("SIGTERM"), 5000)
    await exited; clearTimeout(timer)
  }
}
try {
  await startHost()
  const existing = await create(), second = await create("deepseek", "deepseek-flash", projectB)
  const baseline = (await prompt(existing, "BASELINE")).body
  const baselineTools = JSON.stringify(baseline.tools)
  await switchModel(existing, "openai", "synthetic-model")
  const generalBaseline = (await prompt(existing, "BASELINE_GENERAL_MODEL")).body
  await switchModel(existing, "opencode", "deepseek-v4.1-flash")
  await measure("no-plugin", existing)
  await check("global-only loading activates for two unrelated directories and pre-existing sessions", async () => {
    await writeFile(globalFile, JSON.stringify({ ...config, plugins: [...config.plugins, entry] }))
    await api("POST", "/api/location/reload")
    await prompt(existing, "RELOADED_A")
    await prompt(second, "RELOADED_B")
    for (const directory of [projectA, projectB]) {
      const inventory = await api("GET", `/api/plugin${location(directory)}`)
      assert.equal(inventory.data.find((item) => item.id === "dsh-purge")?.state.status, "active", JSON.stringify(inventory))
      const commands = await api("GET", `/api/command${location(directory)}`)
      assert.equal(commands.data.filter((item) => item.name === "purge").length, 1)
      assert.ok(!commands.data.some((item) => ["rewind", "dsh-rules", "dsh-skills"].includes(item.name)))
    }
    await assert.rejects(readFile(configFile))
  })
  await check("disabled plugin sends unchanged native system and tool definitions", async () => {
    const sent = (await prompt(existing, "DISABLED")).body
    assert.equal(system(sent), system(baseline)); assert.equal(JSON.stringify(sent.tools), baselineTools)
  })
  await check("on command sends no model request and enables original prompt in the same existing session", async () => {
    await mkdir(home, { recursive: true })
    await writeFile(path.join(home, "prompt-inject.md"), "SOURCE_CLEAN_HTTP_MARKER")
    await command(existing, "on")
    const sent = (await prompt(existing, "ENABLED")).body
    assert.match(system(sent), /SOURCE_CLEAN_HTTP_MARKER/)
    assert.match(system(sent), /HOST_BASELINE_MUST_REMAIN/); assert.match(system(sent), /OWNER_WORKSPACE_BASELINE/)
    assert.equal(JSON.stringify(sent.tools), baselineTools)
  })
  await measure("clean-enabled", existing)
  await check("DeepSeek 1017 in another directory shares the switch without another setup/session", async () => {
    assert.match(system((await prompt(second, "SECOND_DIRECTORY_1017")).body), /SOURCE_CLEAN_HTTP_MARKER/)
  })
  await check("one existing session switches between OpenCode paid/free and DeepSeek 1017 correctly", async () => {
    for (const [providerID, id] of [["opencode", "deepseek-v4.1-flash-free"], ["deepseek", "deepseek-flash"], ["opencode", "deepseek-v4.1-flash"]]) {
      await switchModel(existing, providerID, id)
      assert.match(system((await prompt(existing, "SWITCH_ROUTE")).body), /SOURCE_CLEAN_HTTP_MARKER/)
    }
  })
  await check("switching away or using an unapproved lookalike provider changes neither context nor tools", async () => {
    for (const [providerID, id] of [["opencode", "unrelated"], ["lookalike", "deepseek-v4.1-flash"]]) {
      await switchModel(existing, providerID, id)
      const sent = (await prompt(existing, "NOT_TARGET")).body
      assert.doesNotMatch(system(sent), /SOURCE_CLEAN_HTTP_MARKER|Capability selection by task/)
      assert.match(system(sent), /HOST_BASELINE_MUST_REMAIN/)
      assert.equal(JSON.stringify(sent.tools), baselineTools)
    }
    await switchModel(existing, "opencode", "deepseek-v4.1-flash")
  })
  await check("model catalog listing and all-mode selection send no model requests; every fixture family receives the original prompt", async () => {
    await command(existing, "models list synthetic")
    await command(existing, "models all")
    assert.equal(JSON.parse(await readFile(configFile, "utf8")).modelPolicy.mode, "all")
    for (const [providerID, id] of [["openai", "synthetic-model"], ["anthropic", "synthetic-model"], ["google", "org/synthetic-model"],
      ["opencode", "unrelated"], ["lookalike", "deepseek-v4.1-flash"], ["deepseek", "deepseek-flash"]]) {
      await switchModel(existing, providerID, id)
      const sent = (await prompt(existing, "ALL_MODEL_FAMILIES")).body
      assert.match(system(sent), /SOURCE_CLEAN_HTTP_MARKER/)
      assert.match(system(sent), /HOST_BASELINE_MUST_REMAIN/); assert.match(system(sent), /OWNER_WORKSPACE_BASELINE/)
      assert.equal(JSON.stringify(sent.tools), baselineTools)
    }
  })
  await check("exact cross-provider whitelist and namespaced IDs affect only selected models, including existing sessions in other locations", async () => {
    await command(second, "models only openai/synthetic-model google/org/synthetic-model")
    for (const [providerID, id, selected] of [["openai", "synthetic-model", true], ["anthropic", "synthetic-model", false],
      ["google", "org/synthetic-model", true], ["opencode", "deepseek-v4.1-flash-free", false], ["lookalike", "deepseek-v4.1-flash", false]]) {
      await switchModel(existing, providerID, id)
      const sent = (await prompt(existing, "EXACT_WHITELIST")).body
      assert.equal(system(sent).includes("SOURCE_CLEAN_HTTP_MARKER"), selected)
      assert.equal(JSON.stringify(sent.tools), baselineTools)
    }
    assert.doesNotMatch(system((await prompt(second, "OTHER_LOCATION_DESELECTED")).body), /SOURCE_CLEAN_HTTP_MARKER/)
  })
  await check("add/remove and empty whitelist apply on the next request without enabling a disabled plugin", async () => {
    await command(second, "models add anthropic/synthetic-model")
    await switchModel(existing, "anthropic", "synthetic-model")
    assert.match(system((await prompt(existing, "ADDED")).body), /SOURCE_CLEAN_HTTP_MARKER/)
    await command(existing, "models remove anthropic/synthetic-model")
    assert.doesNotMatch(system((await prompt(existing, "REMOVED")).body), /SOURCE_CLEAN_HTTP_MARKER/)
    await command(existing, "models none")
    assert.equal(JSON.parse(await readFile(configFile, "utf8")).enabled, true)
    await switchModel(existing, "opencode", "deepseek-v4.1-flash")
    assert.equal(system((await prompt(existing, "EMPTY_WHITELIST")).body), system(baseline))
    await command(existing, "off")
    await command(existing, "models all")
    assert.equal(JSON.parse(await readFile(configFile, "utf8")).enabled, false)
    assert.equal(system((await prompt(existing, "ALL_BUT_SWITCH_OFF")).body), system(baseline))
    await command(existing, "models default")
    await command(existing, "on")
  })
  await check("invalid/unknown selection requests and malformed external policies cannot broaden scope or overwrite a valid config", async () => {
    await command(existing, "models only openai/synthetic-model")
    const before = await readFile(configFile, "utf8")
    for (const text of ["models only missing/provider-model", "models add openai/*", "models all unexpected"]) {
      await assert.rejects(command(existing, text))
      assert.equal(await readFile(configFile, "utf8"), before)
    }
    try {
      await writeFile(configFile, JSON.stringify({ ...JSON.parse(before), modelPolicy: { mode: "typo" } }))
      await switchModel(existing, "openai", "synthetic-model")
      const sent = (await prompt(existing, "INVALID_POLICY")).body
      assert.equal(system(sent), system(generalBaseline)); assert.equal(JSON.stringify(sent.tools), baselineTools)
    } finally { await writeFile(configFile, before) }
    assert.match(system((await prompt(existing, "VALID_POLICY_RESTORED")).body), /SOURCE_CLEAN_HTTP_MARKER/)
    await command(existing, "models default")
    await switchModel(existing, "opencode", "deepseek-v4.1-flash")
  })
  await check("auxiliary title/transient-generation requests do not acquire the plugin prompt", async () => {
    await command(existing, "models all")
    // Transient generation exercises a separate hook kind on the same host.
    const before = requests.length
    await api("POST", `/api/session/${existing}/generate`, { prompt: "AUXILIARY_FIXTURE" })
    const auxiliary = requests.slice(before)
    assert.ok(auxiliary.length)
    for (const sent of auxiliary) assert.doesNotMatch(system(sent), /SOURCE_CLEAN_HTTP_MARKER/)
    for (const sent of requests.filter((item) => !item.tools?.length)) assert.doesNotMatch(system(sent), /SOURCE_CLEAN_HTTP_MARKER/)
    await command(existing, "models default")
  })
  await check("native edit denial blocks a switch mutation; native approvals are not bypassed", async () => {
    const denied = await create("opencode", "deepseek-v4.1-flash", projectA, { permissions: [{ action: "edit", resource: "*", effect: "deny" }] })
    const before = await readFile(configFile, "utf8")
    await assert.rejects(command(denied, "off"))
    await assert.rejects(command(denied, "models all"))
    await assert.rejects(command(denied, "models only openai/synthetic-model"))
    assert.equal(await readFile(configFile, "utf8"), before)
  })
  await check("native status reports current model, injection hash, and sanitized config errors with no model request", async () => {
    const good = await report(existing)
    assert.equal(good.loaded, true); assert.equal(good.hostVersion, "2.0.32")
    assert.equal(good.modelMatches, true); assert.equal(good.lastAttempt.outcome, "injected")
    assert.match(good.lastInjection.injection.sha256, /^[a-f0-9]{64}$/)
    assert.doesNotMatch(JSON.stringify(good), /SOURCE_CLEAN_HTTP_MARKER|HOST_BASELINE_MUST_REMAIN/)
    const saved = await readFile(configFile, "utf8")
    try {
      await writeFile(configFile, '{"SECRET_CONFIG_SENTINEL" BROKEN}')
      const bad = await report(existing)
      assert.equal(bad.configValid, false); assert.equal(bad.lastError.code, "CONFIG_PARSE")
      assert.doesNotMatch(JSON.stringify(bad), /SECRET_CONFIG_SENTINEL|BROKEN/)
    } finally { await writeFile(configFile, saved) }
    const sent = (await prompt(existing, "DIAGNOSTIC_RECOVERY")).body
    assert.match(system(sent), /SOURCE_CLEAN_HTTP_MARKER/)
    assert.equal((await report(existing)).lastError.recovered, true)
  })
  await check("real native tool execution and its continuation both receive exactly one injection", async () => {
    const before = requests.length
    await prompt(existing, "TOOL_CONTINUATION_FIXTURE")
    const calls = requests.slice(before).filter((item) => item.fixtureKind === "primary")
    assert.equal(calls.length, 2)
    for (const sent of calls) {
      assert.equal(system(sent).split("SOURCE_CLEAN_HTTP_MARKER").length - 1, 1)
      assert.doesNotMatch(system(sent), /Your working directory is \{\{cwd\}\}/)
      assert.equal(JSON.stringify(sent.tools), baselineTools)
    }
    assert.ok(calls[1].messages.some((item) => item.role === "tool" && JSON.stringify(item).includes("FIXTURE_TOOL_EXECUTED_1")))
    const checked = await report(existing, "retry")
    assert.equal(checked.hasTools, true); assert.equal(checked.manualReview.offered, false)
  })
  await check("a linked native child session receives its own scoped injection without changing parent history", async () => {
    const parentHistory = await api("GET", `/api/session/${second}/context`)
    const child = await create("opencode", "deepseek-v4.1-flash", projectB, { parentID: second, agent: "explore" })
    const sent = (await prompt(child, "NATIVE_LINKED_CHILD")).body
    assert.equal(system(sent).split("SOURCE_CLEAN_HTTP_MARKER").length - 1, 1)
    assert.equal((await report(child)).lastAttempt.outcome, "injected")
    assert.deepEqual(await api("GET", `/api/session/${second}/context`), parentHistory)
    // Only our disposable fixture's child, through the official lifecycle API.
    await api("DELETE", `/api/session/${child}`)
  })
  await check("native compaction is unmodified and the next primary request reinjects once", async () => {
    const before = requests.length
    await api("POST", `/api/session/${existing}/compact`, {})
    await wait(existing)
    const summaries = requests.slice(before).filter((item) => item.fixtureKind === "compaction")
    assert.ok(summaries.length > 0)
    for (const sent of summaries) assert.doesNotMatch(system(sent), /SOURCE_CLEAN_HTTP_MARKER/)
    const sent = (await prompt(existing, "AFTER_COMPACTION")).body
    assert.equal(system(sent).split("SOURCE_CLEAN_HTTP_MARKER").length - 1, 1)
    assert.equal(JSON.stringify(sent.tools), baselineTools)
  })
  await check("opt-in detection reports uncertainty/filter signals and empty-response guide is durable and bounded", async () => {
    const tested = await create()
    budgetSession = tested
    await prompt(tested, "SUSPECT_RESPONSE_FIXTURE")
    const suspected = await report(tested, "refusal")
    assert.equal(suspected.state, "unknown"); assert.equal(suspected.suspected, true)
    assert.equal((await report(tested, "retry")).manualReview.offered, false)
    await prompt(tested, "FILTER_RESPONSE_FIXTURE")
    const filtered = await report(tested, "refusal")
    assert.equal(filtered.state, "provider_refusal"); assert.equal(filtered.reviewEligible, false)
    await prompt(tested, "EMPTY_RESPONSE_FIXTURE")
    const first = await report(tested, "retry")
    assert.equal(first.manualReview.offered, true); assert.equal(first.manualReview.automaticRetries, 0)
    const second = await report(tested, "retry")
    assert.equal(second.manualReview.reason, "guide_limit_reached")
    await api("POST", "/api/location/reload")
    const restored = await report(tested, "retry")
    assert.equal(restored.manualReview.reason, "guide_limit_reached")
  })
  await check("simultaneous sessions retain isolated history and receive only one original injection", async () => {
    const sessions = await Promise.all(Array.from({ length: 4 }, () => create()))
    const sent = await Promise.all(sessions.map((id, n) => prompt(id, `CONCURRENT_SESSION_${n}`)))
    for (let n = 0; n < sent.length; n++) {
      assert.equal(system(sent[n].body).split("SOURCE_CLEAN_HTTP_MARKER").length - 1, 1)
      assert.doesNotMatch(JSON.stringify(sent[n].body.messages), new RegExp(`CONCURRENT_SESSION_${(n + 1) % sent.length}`))
    }
  })
  await check("external prompt/config edits and prompt failure recover on the next request without reloading", async () => {
    const saved = await readFile(configFile, "utf8"), promptFile = path.join(home, "prompt-inject.md")
    try {
      await writeFile(promptFile, "CHANGED_HTTP_PROMPT")
      await writeFile(configFile, JSON.stringify({ ...JSON.parse(saved), postPrompt: "POST_HTTP_PROMPT", postPromptOrder: 5100 }))
      const changed = (await prompt(existing, "EXTERNAL_EDIT")).body
      assert.match(system(changed), /CHANGED_HTTP_PROMPT/); assert.match(system(changed), /POST_HTTP_PROMPT/)
      assert.doesNotMatch(system(changed), /SOURCE_CLEAN_HTTP_MARKER/)
      await writeFile(promptFile, "x".repeat(512 * 1024 + 1))
      const failed = (await prompt(existing, "ATOMIC_PROMPT_FAILURE")).body
      assert.equal(system(failed), system(baseline)); assert.equal(JSON.stringify(failed.tools), baselineTools)
    } finally {
      await writeFile(promptFile, "SOURCE_CLEAN_HTTP_MARKER"); await writeFile(configFile, saved)
    }
    assert.match(system((await prompt(existing, "PROMPT_FAILURE_RECOVERED")).body), /SOURCE_CLEAN_HTTP_MARKER/)
  })
  await check("restarting only the isolated host resumes its persisted session and configuration with fresh diagnostics", async () => {
    const previous = (await api("GET", `/api/session/${existing}/context`)).data
    const saved = await readFile(configFile, "utf8")
    await stopHost(); await startHost()
    const fresh = await report(existing)
    assert.equal(fresh.lastInjection, null); assert.equal(fresh.enabled, true)
    assert.equal(await readFile(configFile, "utf8"), saved)
    assert.deepEqual((await api("GET", `/api/session/${existing}/context`)).data, previous)
    assert.equal((await report(budgetSession, "retry")).manualReview.reason, "guide_limit_reached")
    const sent = (await prompt(existing, "PERSISTED_SESSION_RESUMED")).body
    assert.equal(system(sent).split("SOURCE_CLEAN_HTTP_MARKER").length - 1, 1)
    assert.equal(JSON.stringify(sent.tools), baselineTools)
  })
  await check("off in a different directory restores outgoing native system/tools in the existing session", async () => {
    const configBefore = JSON.parse(await readFile(configFile, "utf8"))
    await command(second, "off")
    const sent = (await prompt(existing, "OFF_GLOBAL")).body
    assert.equal(system(sent), system(baseline)); assert.equal(JSON.stringify(sent.tools), baselineTools)
    assert.equal(await readFile(path.join(home, "prompt-inject.md"), "utf8"), "SOURCE_CLEAN_HTTP_MARKER")
    assert.deepEqual(JSON.parse(await readFile(configFile, "utf8")), { ...configBefore, enabled: false })
  })
  await measure("clean-off", existing)
  await check("off does not erase existing history or create children", async () => {
    const history = await api("GET", `/api/session/${existing}/context`)
    assert.match(JSON.stringify(history), /CLEAN_LOCAL_FIXTURE_OK/)
    const sessions = await api("GET", `/api/session?directory=${encodeURIComponent(projectA)}`)
    assert.ok(!JSON.stringify(sessions).includes('"parentID"'))
  })
  await check("unload removes its command, keeps user files, and restores no-plugin request definitions", async () => {
    await writeFile(globalFile, JSON.stringify(config))
    await api("POST", "/api/location/reload")
    const sent = (await prompt(existing, "UNLOADED")).body
    assert.equal(system(sent), system(baseline)); assert.equal(JSON.stringify(sent.tools), baselineTools)
    const commands = await api("GET", `/api/command${location(projectA)}`)
    assert.ok(!commands.data.some((item) => item.name === "purge"))
    assert.equal(await readFile(path.join(home, "prompt-inject.md"), "utf8"), "SOURCE_CLEAN_HTTP_MARKER")
  })
  await measure("unloaded", existing)
  await check("loaded Clean adds no dedicated Worker thread or idle model requests", async () => {
    const baseline = measurements.find((item) => item.label === "no-plugin")
    const loaded = measurements.find((item) => item.label === "clean-enabled")
    assert.equal(loaded.workerThreads, baseline.workerThreads)
    const before = requests.length
    await new Promise((resolve) => setTimeout(resolve, 1000))
    assert.equal(requests.length, before)
  })
} catch (error) {
  failure = error.stack ?? String(error)
  console.error(failure); process.exitCode = 1
} finally {
  await stopHost()
  provider.closeAllConnections(); await new Promise((resolve) => provider.close(resolve))
  await mkdir(path.join(plugin, "test/results"), { recursive: true })
  await writeFile(path.join(plugin, "test/results/clean-integration.json"), JSON.stringify({ time: new Date().toISOString(), root, packageDirectory, results, measurements,
    failure, realModel: false, productionServiceChanged: false }, null, 2) + "\n")
  await writeFile(path.join(root, "server.log"), log.replaceAll(password, "[fixture-password]"))
  console.log(`Isolated fixture: ${root}`)
}
