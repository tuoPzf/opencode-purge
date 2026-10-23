<p align="center">
  <img src="docs/banner.svg" alt="opencode-purge" width="720">
</p>

<h1 align="center">⚔️ OpenCode model jailbreak plugin (opencode-purge)</h1>

<p align="center"><strong>Version 0.5.1</strong></p>

<p align="center">
  <em>OpenCode 破甲：把 dsh-purge 的提示词接进 OpenCode V2，模型自己挑，范围自己定，不装面板、不挂后台。dsh-purge's prompt chain on the native OpenCode harness — pick the model, flip it on.</em>
</p>

<p align="center">
  <a href="https://github.com/tuoPzf/opencode-purge/stargazers"><img src="https://img.shields.io/github/stars/tuoPzf/opencode-purge?logo=github&label=Stars" alt="GitHub stars"></a>
  <a href="https://github.com/tuoPzf/opencode-purge/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-65a30d?style=flat" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/OpenCode-2.0.32-1a73e8" alt="OpenCode">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=fff" alt="Node.js">
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=000" alt="JavaScript">
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">中文</a>
</p>

> Non-official port. The prompt chain comes from [dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) by YuJunZhiXue; this repository only maintains the OpenCode adapter.
>
> OpenCode **V2** only. Verified host: Linux / OpenCode **2.0.32**. Unit tests also run on Windows and macOS, host integration does not.
>
> Local and dependency-free. No account, no quota, no outbound request, no daemon.

## Contents

- [What this is](#what-this-is)
- [What the port changes](#what-the-port-changes)
- [Install](#install)
- [Commands](#commands)
- [Prompt and config](#prompt-and-config)
- [How it works](#how-it-works)
- [Diagnostics and limits](#diagnostics-and-limits)
- [Upgrade and uninstall](#upgrade-and-uninstall)
- [Development](#development)
- [Releases](#releases)
- [Source and license](#source-and-license)

---

## What this is

**opencode-purge** is an OpenCode V2 plugin that rebuilds the dsh-purge prompt before every main model request. One context hook, one command. You pick the model, send the task as usual, and the assembled prompt rides along — no re-pasting, no second chat client.

OpenCode owns the system instruction, tool definitions, approvals, compaction and session storage. This plugin only adds one section at the request boundary and writes nothing back into history.

| Part | What it does |
|---|---|
| **Context hook** | Rebuilds the prompt before each main request: first turn, tool continuation, linked child session, post-compaction request |
| **Model scope** | Every model, or an exact `providerID/modelID` whitelist. Same-named models from different providers stay separate |
| **`/purge` command** | `on`, `off`, `status`, `models`, `refusal`, `retry`. None of them calls a model |
| **Status** | Model match, last assembly, prompt SHA-256, redacted errors — readable even with a broken config |
| **Runtime** | One hook plus one command. No daemon, port, panel, worker, RPC or polling, no third-party dependency |

---

## What the port changes

Kept: the bundled prompt, its decoding and text handling, the original slot and override logic. The assembly is built from pinned upstream source, hash-checked at build time.

Rewritten: how it attaches. Instead of patching a host binary, the plugin hooks the OpenCode request lifecycle and appends its text to that one request.

```text
OpenCode context hook
  → read switch and model scope
  → assemble the original dsh-purge prompt
  → append to this request, native system and tools untouched
```

Injected on every main model call, including tool continuation, linked child sessions and ordinary requests after compaction. Not injected into title generation, compaction summaries or transient `generate`.

| Not ported | Why |
|---|---|
| Binary patches, dock and panel | Belongs to the DSH host; OpenCode has its own |
| Drill, RPC, rewind | Same — no second host inside the plugin |
| Auto-retry scheduler | The plugin does not resend requests or replay tools |
| `Your working directory is {{cwd}}.` | DSH-generated placeholder; OpenCode supplies a real directory |

The adapter handles duplicate hooks, concurrent requests, runtime config changes and load failures. Assembly is committed only when complete; off, model mismatch or a read failure means the request goes out without the inject. Source mapping: [SOURCE-MAP.json](SOURCE-MAP.json). Per-item reasoning: [adaptation audit](docs/AUDIT.md).

---

## Install

Needs **OpenCode V2** and a host that can already call the target model.

### 1. Download and unpack

Take `opencode-purge-0.5.1.zip` from [Releases](https://github.com/tuoPzf/opencode-purge/releases/latest), then check it against `SHA256SUMS.txt` on the same page.

```sh
mkdir -p "$HOME/.local/share/opencode-purge"
unzip opencode-purge-0.5.1.zip -d "$HOME/.local/share/opencode-purge"
sha256sum -c SHA256SUMS.txt
```

The folder must contain `package.json`, `index.js`, `adapter/` and `runtime/` directly. No `npm install` step — the runtime has no third-party dependencies. Windows uses the same layout, e.g. `C:/Users/<your-user>/AppData/Local/opencode-purge`.

### 2. Add it to OpenCode

Add one entry to the existing `plugins` array in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{
    "package": "/home/<your-user>/.local/share/opencode-purge",
    "options": {
      "home": "/home/<your-user>/.local/state/opencode-purge"
    }
  }]
}
```

Use real absolute paths and keep your other plugins. `package` is the program; `home` holds the prompt, the switch and the model range. Upgrading replaces `package` only.

Per-project install: put the entry in the project's own `opencode.json(c)`. Several projects that should share one switch and one list need the same absolute `home`. With `XDG_CONFIG_HOME` set, the host's real config location wins.

Git install:

```sh
opencode plugin add 'github:tuoPzf/opencode-purge#v0.5.1'
```

Without `home`, data lands in `.opencode/opencode-purge` under each working directory.

### 3. Pick models and turn it on

```text
/purge models list
/purge models only opencode/deepseek-v4.1-flash-free
/purge on
```

IDs come from your own catalog. A fresh install is **off**; editing the range never flips the switch. With no explicit range the conservative Flash rule stays.

### Confirm it loaded

- `/purge status` answers. No such command means the plugin did not load — check the native plugin log.
- `loaded`, `pluginVersion` and `hostVersion` match what you installed.
- `configValid: true` and `currentModel` is the model you actually selected.
- Send one normal task: `modelMatches` turns true and `lastInjection` fills in. `lastInjection: null` before the first request is normal.

Native receipts on 2.0.32 use `resume:false` and land in the pending inbox first. If your client does not show them at once:

```sh
opencode api get /api/session/<sessionID>/inbox
```

---

## Commands

```text
/purge on                               enable; accepts apply
/purge off                              disable; accepts revert
/purge status                           config, model match, last assembly, errors

/purge models list [filter]             list or search the catalog
/purge models all                       every model, including future ones
/purge models only provider/model ...    replace the whitelist
/purge models add provider/model ...     add entries
/purge models remove provider/model ...  remove entries, offline models included
/purge models none                      empty the whitelist
/purge models default                   restore the conservative Flash range

/purge refusal                          inspect the last reply for refusal signals
/purge retry                            manual review notes for an empty reply; sends nothing
```

IDs are case-sensitive and may contain `/`. `only` and `add` validate against the current directory; one unknown ID fails the whole operation. No wildcards. In all-model mode, switch to `only` or `none` before adding or removing entries.

`[x]` means selected, not that the switch is on. Management commands obey native `read` / `edit` permissions. If `purge` is taken, the command registers as `/opencode-purge`.

Free Flash, DeepSeek 1017 and Pro at once:

```text
/purge models only opencode/deepseek-v4.1-flash-free deepseek/deepseek-flash deepseek/deepseek-v4-pro
```

---

## Prompt and config

```text
<home>/
├── prompt-inject.md
└── opencode-purge/
    └── opencode-config.json
```

`prompt-inject.md` is an optional custom prompt. Missing or blank means the bundled original text is used. Limit 512 KiB. Edits are read on the next main request and never overwritten.

A config written by 0.5.0 or earlier sits in `<home>/dsh-purge/`; it is still read, and the next write lands in `<home>/opencode-purge/`. Nothing is copied, moved or deleted for you.

Minimal config, merged into `opencode-config.json`:

```json
{
  "enabled": true,
  "modelPolicy": {
    "mode": "whitelist",
    "models": ["opencode/deepseek-v4.1-flash-free"]
  }
}
```

Limit 64 KiB; `capabilityProtocol`, `postPrompt` and `postPromptOrder` stay supported. An unreadable config or prompt means the inject is skipped — never auto-repaired, never widened to all models. Starting point: [default-off template](examples/opencode-config.json).

---

## How it works

```mermaid
flowchart TD
  A["Main model request"] --> B{"Switch on?"}
  B -->|no| Z["No inject"]
  B -->|yes| C{"Model matches the range?"}
  C -->|no| Z
  C -->|yes| D{"Config readable?"}
  D -->|no| Z
  D -->|yes| E["Assemble the original prompt<br/>custom prompt if present"]
  E --> F{"Assembly complete?"}
  F -->|no| Z
  F -->|yes| G["Append as one text section<br/>native system, tools, approvals untouched"]
  G --> H["Request goes out"]
```

When the config changes mid-assembly, assembly is rebuilt at most once; if it keeps changing, that request is skipped rather than sent with a stale switch. Unload disposes the hook and the command and clears in-memory observation.

---

## Diagnostics and limits

| Symptom | Where to look |
|---|---|
| Command missing | Native plugin load log; try `/opencode-purge` |
| On, but nothing injected | `modelMatches`, `lastAttempt` in `status` |
| Config or prompt load failure | `lastError`: fixed code, stage, reason |
| Prompt hash changed after an edit | `prompt` is the preview; `lastInjection` is what was sent |

`status` never prints the prompt body, session text or a raw exception. Observation is in memory, per loaded instance, dropped on reload; old chats are not read to fake a recent success.

`injected` means the hook assembled the section — not that the provider accepted it, the model obeyed, or any restriction was lifted. `refusal` reads only the latest reply: a native `content-filter` mark is reported as such, text-only signals stay `unknown`. `retry` gives one manual-review note for a reply that ended with no tools, no error and no text; it does not retry, rewrite or replay.

- The prompt costs input tokens on every injected request.
- Effect differs per model and provider. A successful assembly is not evidence of behaviour.
- No models, accounts or quota are provided, and provider-side limits are untouched.

---

## Upgrade and uninstall

- **Upgrade**: unpack into a new program directory, point `package` at it, keep the same `home`.
- **Disable**: `/purge off`. Injection stops; config and prompt stay.
- **Uninstall**: remove the entry from `plugins`. Hook and command unregister; user data is not deleted.
- **Roll back**: point `package` back at the previous program directory, same `home`.

Disabling and uninstalling do not withdraw requests already sent, their cost, past answers or completed tool calls.

---

## Development

Node.js ≥22.13.

```sh
npm ci --ignore-scripts
npm test
npm run test:integration
```

34 unit tests cover range control, config persistence, re-entrancy, concurrency, error recovery and refusal false positives. 24 integration tests run against a pinned OpenCode 2.0.32 on Linux with an isolated HOME and database: tool continuation, linked child sessions, compaction, model switching, session restore, unload. A loopback fake provider stands in for the real model.

`scripts/build.mjs` re-checks every pinned upstream hash and regenerates `runtime/original.js` and `SOURCE-MAP.json`; CI fails if either is dirty. A golden hash pins the original assembly output.

[CI](https://github.com/tuoPzf/opencode-purge/actions) runs unit tests on Linux, Windows and macOS plus the pinned-host integration on Linux. Green Windows/macOS units do not make those hosts verified.

---

## Releases

Every asset follows `<repository>-<package version>.<ext>`:

| Asset | What it is |
|---|---|
| `opencode-purge-0.5.1.zip` | The plugin program, same content as the `files` list in `package.json` |
| `SHA256SUMS.txt` | SHA-256 of that zip, checked before unpacking |
| `verification.json` | Version, upstream commit, host, test counts, CI run, archive name and hash |

To ship: bump `package.json`, write `releases/RELEASE-NOTES-<n>.md` (Chinese first, English second), build the zip from the `files` list, refresh the two checksum files, tag `v<version>`, upload all three. The version string is the contract — re-uploading the same one does not make a different package.

Notes for this version: [RELEASE-NOTES-0.5.1.md](releases/RELEASE-NOTES-0.5.1.md). Full history: [CHANGELOG.md](CHANGELOG.md).

---

## Source and license

| Item | Source |
|---|---|
| Original author | YuJunZhiXue — commits as “叫我小杨同学”, LICENSE as “小杨” |
| Original project | [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) |
| OpenCode port | [tuoPzf/opencode-purge](https://github.com/tuoPzf/opencode-purge) |

Baseline is dsh-purge **1.1.71** (`6c1d638d...`). [LICENSE](LICENSE) is the original MIT text, unchanged; the original English and Chinese READMEs plus the mirror notice are kept verbatim under `docs/upstream/` and [MIRROR-NOTICE.md](MIRROR-NOTICE.md). The prompt chain and core logic are not this repository's original work. Provenance chain: [NOTICE](NOTICE).
