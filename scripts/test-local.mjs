// No host starts, network, package installation, production files, or global
// state. Explicit owner authorization is required before invoking this runner.
import { mkdir, realpath, mkdtemp, writeFile, symlink } from "node:fs/promises"
import { spawn, execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

if (process.env.PURGE_TEST_AUTHORIZED !== "1") throw Error("Owner test authorization is required; set PURGE_TEST_AUTHORIZED=1 only after approval")
const root = await realpath(path.dirname(path.dirname(fileURLToPath(import.meta.url))))
const suite = process.argv[2] ?? "all"
if (!["restore", "audit", "all"].includes(suite) || process.argv.length > 3) throw Error("Use test-local.mjs [restore|audit|all]")
const local = path.join(root, ".test-home")
await mkdir(local, { recursive: true })
if (await realpath(local) !== local) throw Error("Test home must not be a symlink")
const env = { ...process.env, HOME: local, USERPROFILE: local, XDG_CONFIG_HOME: path.join(local, "config"),
  XDG_DATA_HOME: path.join(local, "data"), XDG_STATE_HOME: path.join(local, "state"), XDG_CACHE_HOME: path.join(local, "cache"),
  TMPDIR: path.join(local, "tmp"), TMP: path.join(local, "tmp"), TEMP: path.join(local, "tmp"),
  NODE_COMPILE_CACHE: path.join(local, "node-cache"), PURGE_TEST_ROOT: root }
delete env.NODE_OPTIONS
delete env.NODE_V8_COVERAGE
for (const directory of [env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME, env.TMPDIR, env.NODE_COMPILE_CACHE]) {
  await mkdir(directory, { recursive: true })
  if (await realpath(directory) !== directory) throw Error("Test state must remain inside this project")
}
if (suite === "all" || suite === "audit") {
  // Node's permission mode refuses fs.symlink even when both ends are allowed.
  // Pre-create this exact, project-local fixture in the parent; never grant the
  // test child unrestricted fs.write or subprocess permissions to work around it.
  const fixture = await mkdtemp(path.join(local, "profile-symlink-"))
  const inside = path.join(fixture, "home"), outside = path.join(fixture, "outside-home")
  await mkdir(inside)
  await mkdir(outside)
  await writeFile(path.join(outside, "fixture.md"), "OUTSIDE-HOME-BUT-STILL-IN-PROJECT")
  await symlink("../outside-home/fixture.md", path.join(inside, "link.md"))
  env.PURGE_TEST_SYMLINK_HOME = inside
  if (process.platform === "linux") {
    const fifo = await mkdtemp(path.join(local, "fifo-"))
    await mkdir(path.join(fifo, "opencode-purge"))
    execFileSync("mkfifo", [path.join(fifo, "opencode-purge/opencode-config.json"), path.join(fifo, "prompt-inject.md")], { env })
    env.PURGE_TEST_FIFO_HOME = fifo
  }
}
const selection = suite === "restore" ? ["--test-name-pattern=off|unload|commands|unselected|another plugin|observer failure|restoration"]
  : suite === "audit" ? ["--test-name-pattern=review:"] : []
const child = spawn(process.execPath, ["--experimental-permission", "--allow-fs-read=*", `--allow-fs-write=${root}`,
  "--experimental-test-isolation=none", "--import", "./test/no-network.mjs", "--test", ...selection, "test/regression.test.mjs", "test/purge-v2.test.mjs"], { cwd: root, env, stdio: "inherit" })
child.on("error", () => { process.exitCode = 1 })
child.on("exit", (code, signal) => { process.exitCode = signal ? 1 : code ?? 1 })
