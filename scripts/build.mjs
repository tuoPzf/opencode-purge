import { readFile, writeFile, mkdir } from "node:fs/promises"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import path from "node:path"
import ts from "typescript"
import { build } from "esbuild"

const root = fileURLToPath(new URL("../", import.meta.url))
const manifest = JSON.parse(await readFile(path.join(root, "upstream-manifest.json"), "utf8"))
for (const [name, hash] of Object.entries(manifest.files)) {
  const content = await readFile(path.join(root, "upstream", name))
  if (createHash("sha256").update(content).digest("hex") !== hash) throw Error(`Upstream modified: ${name}`)
}
const source = await readFile(path.join(root, "upstream/lib/core.js"), "utf8")
const ast = ts.createSourceFile("core.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
const names = new Set(["normalizeOverride", "defaultOverrideText"]), parts = [], mapping = {}
for (const statement of ast.statements) {
  const name = ts.isFunctionDeclaration(statement) ? statement.name?.text : undefined
  if (!names.has(name)) continue
  parts.push(statement.getText(ast))
  mapping[`core#${name}`] = { source: "lib/core.js", line: ast.getLineAndCharacterOfPosition(statement.getStart(ast)).line + 1 }
  names.delete(name)
}
if (names.size) throw Error("Missing original prompt functions")
await mkdir(path.join(root, "runtime"), { recursive: true })
const result = await build({
  stdin: { contents: `import { openSlot } from "./upstream/lib/table-read.js";\nexport { rewritePromptAssembly } from "./upstream/lib/identity.js";\n${parts.join("\n")}`,
    resolveDir: root, sourcefile: "original-entry.js", loader: "js" },
  bundle: true, platform: "node", format: "esm", target: "node22", treeShaking: true,
  outfile: path.join(root, "runtime/original.js"), metafile: true,
  banner: { js: "// Built from pinned dsh-purge 1.1.71 original source. See SOURCE-MAP.json." },
  plugins: [{ name: "no-unused-server-cards", setup(builder) {
    // No server registry in Clean. Avoid implicit DSH_HOME discovery and fs/global
    // state, rather than shipping the original network/target management subsystem.
    builder.onResolve({ filter: /^\.\/net-scope\.js$/ }, () => ({ path: "no-server-cards", namespace: "clean" }))
    builder.onLoad({ filter: /.*/, namespace: "clean" }, () => ({ contents: 'export function ownServerNote() { return "" }', loader: "js" }))
  } }],
})
await writeFile(path.join(root, "SOURCE-MAP.json"), JSON.stringify({ upstream: manifest.commit,
  declarations: mapping, inputs: Object.keys(result.metafile.inputs),
  adaptation: "Original rewritePromptAssembly and default slot retained; native sections never rewritten; ownServerNote returns empty because server/Drill management was removed.",
  adapter: { file: "adapter/state.js", omittedSection: { name: "deployment:persona-suffix", text: "Your working directory is {{cwd}}." },
    reason: "Only the exact DSH-generated identity suffix is omitted at the OpenCode boundary. Native directory instructions and custom prompt placeholders are preserved." },
  bytesInRuntime: Object.fromEntries(Object.entries(Object.values(result.metafile.outputs)[0].inputs).map(([name, value]) => [name, value.bytesInOutput])),
}, null, 2) + "\n")
console.log(`Verified ${Object.keys(manifest.files).length} pinned source files; built prompt-only original runtime.`)
