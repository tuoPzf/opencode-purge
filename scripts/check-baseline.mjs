import { readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"

if (process.env.PURGE_TEST_AUTHORIZED !== "1") throw Error("Owner verification authorization is required")
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(await readFile(path.join(root, "baseline/installed-manifest.json"), "utf8"))
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex")
for (const [name, expected] of Object.entries(manifest.files)) {
  const bytes = await readFile(path.join(root, "baseline/installed-0.5.1", name))
  if (digest(bytes) !== expected) throw Error(`Immutable baseline changed: ${name}`)
}
const runtime = await readFile(path.join(root, "runtime/original.js"))
if (digest(runtime) !== manifest.files["runtime/original.js"]) throw Error("Legacy Flash runtime changed")
console.log(`Baseline intact: ${Object.keys(manifest.files).length} recovered files; runtime unchanged.`)
