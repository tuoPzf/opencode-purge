# OpenCode Purge

![OpenCode Purge](docs/banner.svg)

**A dsh-purge 1.8.13-derived prompt-injection plugin adapted to OpenCode V2.** It ships the 1214-tuned delivery contract, OpenCode-specific native system replacement, boost reinforcement, outbound request enforcement, exact model selection, clean off/unload behavior, and optional transport diagnostics.

[中文说明](README.zh-CN.md) · [Install](docs/INSTALL.md) · [Configuration](docs/CONFIGURATION.md) · [Diagnostics](docs/DIAGNOSTICS.md) · [Testing](docs/TESTING.md)

## Current version

`0.7.0-dev.1`. The default prompt is the adapted dsh-purge 1.8.13 q74 candidate (delivery contract + Scoped Rules + top-level overrides). Default `nativePromptMode: "replace"` drops conflicting OpenCode identity, behavior rules and AGENTS.md while keeping tools/skills/mcp/env/date; `boost` and the `http.request` late guard are on by default. The legacy 1.1.71 assembly remains available via `promptVersion: "legacy-1.1.71"` and stays byte-for-byte identical to the 0.5.1 fixture. Current source is in this repository.

## What it does

- Adds the new prompt, an OpenCode capability-selection section and a boost block on each selected primary model request, including tool continuations.
- Handles native OpenCode system parts: `replace` drops identity/rules/AGENTS.md and keeps tools/skills/env/date; `strip` and `preserve` are also available. `agentsMd` can keep project AGENTS.md rules while removing `You are a …` persona lines.
- Supports `injectPosition: head | tail | both` and late `latePosition: head | tail`; `bridge` merges with retained other-plugin roles; `append` pins a final block after native system; `agents`/`lateAgents` scope injection by agent.
- `late` is on by default: the final JSON body seen on `http.request` gets the same injection after every context hook; modes `inherit | prepend | replace`, fail-open on errors.
- Selects models by exact `providerID/modelID`, with Flash-compatible defaults (including `opencode-go`, `deepseek-v4.1-flash-fast`, and `DeepSeek V4.1 Flash 1214` aliases), a whitelist, or all-model mode.
- Keeps OpenCode native messages, generation settings, permissions and approval flow native; title generation, compaction and transient generation are excluded from primary injection.
- Provides on/off, model selection, status, optional HTTP/WebSocket instruction-presence diagnostics and manual response inspection.
- Runs without third-party runtime dependencies. No separate service, panel or model-facing management tool is installed.

It does **not** patch the OpenCode executable, bypass native approvals, automatically retry refusals, replay tools, rewrite history, or implement the original DSH browser/Drill/rewind subsystems. In the default `replace` mode other plugins' plain `text` system chunks are also dropped; use `nativePromptMode: "preserve"` or add `"text"` to `nativeKeep` if they must remain.

## Install

Download the current **main branch source ZIP** from the project site; signing in is required for downloads. Extract it into a persistent local directory. Do not use the older 0.5.1 Release ZIP if you want this version.

Add the local plugin directory to `opencode.json` or `opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-purge",
      "options": { "home": "/absolute/path/to/purge-data" }
    }
  ]
}
```

Use paths for your own machine and preserve other plugins/configuration. OpenCode watches configuration changes; a routine service restart is unnecessary. See [installation and upgrades](docs/INSTALL.md).

## Commands

Commands manage this plugin without sending a model request. **Results are written to the OpenCode server log**, not inserted as chat messages. If `/purge` is already occupied, the plugin registers `/opencode-purge` instead.

| Command | Effect |
| --- | --- |
| `/purge on` / `/purge off` | Enable/disable injection for subsequent requests. |
| `/purge status` | Configuration, current selection, prompt hash and diagnostic state. |
| `/purge models list [filter]` | Inspect the catalog and selection. |
| `/purge models only provider/model` | Replace the whitelist; multiple IDs are space-separated. |
| `/purge models add provider/model` / `remove provider/model` | Change an existing whitelist. |
| `/purge models all` / `none` / `default` | All models, empty selection, or legacy Flash scope. |
| `/purge trace on` / `off` / `status` | Optional bounded native-transport observation. |
| `/purge refusal` | Inspect the latest assistant response on demand. |
| `/purge retry` | At most one manual-review guide for an eligible empty response; sends nothing. |

For example, `/purge models only deepseek/deepseek-flash` selects the DeepSeek Flash ID **if that exact entry exists in your catalog**. Selection does not turn the main switch on; use `/purge on` separately. Unselected models remain native.

## Clean off and unload

Off stops adding or rewriting prompt content for subsequent requests. The original native system array is restored for the same event/request after off; later native requests are untouched. Unload disposes its hooks and commands. Management commands do not create synthetic history receipts; configuration and prompt files remain yours.

An already-built/sent request, an old chat receipt from an earlier version, a model response or a completed external tool action cannot be undone. See [behavior and limits](docs/MODEL-POLICY.md).

## Prompts and diagnostics

The default bundled prompt is generated from `upstream/prompts/dsh-purge-1.8.13-opencode.md` into `runtime/default-prompt.js`; provenance and hashes are in `prompt-manifest.json`. Set `promptVersion: "legacy-1.1.71"` for the old behaviour. `promptProfiles` can override one exact model with a local file; `plain` removes only the outer legacy envelope. `nativePromptMode` defaults to `replace`; `boost` and `late` default to on. See [configuration](docs/CONFIGURATION.md).

Transport tracing is off by default. A `complete` result means the expected sections were present at the observed outgoing instruction fields, **not** that a provider accepted them or that the model complied. Diagnostics never replace requests or response streams. See [diagnostics](docs/DIAGNOSTICS.md).

## Verification

- Local regression: **59/59** (43 cases in `regression.test.mjs` + 16 cases in `purge-v2.test.mjs`); review and restore filters remain available.
- The 0.5.1 fixture and `runtime/original.js` hash remain unchanged; `legacy-1.1.71` default/custom/empty fallback assembly stays byte-for-byte identical to the old baseline.
- New prompt, boost, capability, tail/both, native replace/strip and late request rewrites are covered by offline fixtures; no real-model calls or network access.
- Official OpenCode 2.1.4 isolated host acceptance must be rerun in the target environment; real-model effect requires separate authorization (see `docs/TESTING.md`).

See [testing](docs/TESTING.md) and [review notes](docs/AUDIT.md) for reproduction and limits.

## Upstream and license

Original project: [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge), by 小杨. The new prompt is derived from the community-maintained [kingcharleslzy-ai/dsh-purge 1.8.13](https://github.com/kingcharleslzy-ai/dsh-purge) (commit `f37bd92`), adapted for OpenCode. `runtime/original.js` and the legacy Flash baseline remain pinned to **1.1.71**. Native replacement and late-rewrite ideas reference [gqcdm/opencode-ds-purge](https://github.com/gqcdm/opencode-ds-purge).

[LICENSE](LICENSE), [NOTICE](NOTICE), [MIRROR-NOTICE.md](MIRROR-NOTICE.md), [upstream manifest](upstream-manifest.json), [prompt manifest](prompt-manifest.json), [source map](SOURCE-MAP.json) and the [original READMEs](docs/upstream/README.md) preserve attribution and provenance. The upstream README contains additional stated restrictions that differ from its MIT license text; this port does not resolve that discrepancy or grant unconditional redistribution/commercial permission.
