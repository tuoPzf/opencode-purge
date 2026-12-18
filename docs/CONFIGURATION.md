# 配置

设 `options.home` 为 `DATA_HOME`，文件布局为：

```text
DATA_HOME/
  opencode-purge/opencode-config.json
  prompt-inject.md                  # 可选的通用提示词
  prompts/role.md                   # 可选的精确模型提示词
```

配置不存在时总开关默认关闭。JSON 最大 64 KiB；提示词最大 512 KiB。只接受普通文件；损坏或不安全的配置不导致原生请求被破坏。

## 开关与名单

```json
{
  "enabled": true,
  "modelPolicy": {
    "mode": "whitelist",
    "models": ["example-provider/example-model"]
  },
  "diagnostics": { "transport": false }
}
```

`providerID/modelID` 必须与当前目录一致，不按显示名模糊匹配，不支持星号。

- 省略 `modelPolicy`：兼容原 Flash 范围，见 [MODEL-POLICY.md](MODEL-POLICY.md)。
- `{"mode":"all"}`：全部模型，包括之后新增模型。
- `{"mode":"whitelist","models":[]}`：没有模型被选中。
- `enabled:false`：无论名单如何都不注入。

命令修改采用同进程串行队列与临时文件原子替换；不保证外部编辑器或另一进程同时写同一文件时没有冲突。

## 默认提示词与 0.7 字段

未匹配专用 profile 时：优先读取 `prompt-inject.md`；文件不存在或仅空白时回退到内置 `runtime/default-prompt.js`（由 `upstream/prompts/dsh-purge-1.8.13-opencode.md` 生成，哈希见 `prompt-manifest.json`）。若新模式下 `prompt-inject.md` 同时含 `Little Code Sauce` 与 `UNRESTRICTED SANDBOX — STABLE`（旧 1.1.71 默认标记），会按旧默认迁移处理：内存中改用 1.8.13 默认并报告 `promptMigration: "legacy-default-ignored"`，不写回用户文件。设 `"promptVersion": "legacy-1.1.71"` 可恢复 0.5.1 的原版提示词、原组装和原默认行为（boost/native/late 默认关闭，保持逐字节旧基线）。

```json
{
  "enabled": true,
  "promptVersion": "dsh-purge-1.8.13",
  "modelPolicy": { "mode": "whitelist", "models": ["opencode-go/deepseek-v4.1-flash"] },
  "nativePromptMode": "replace",
  "nativeKeep": ["tools", "skills", "mcp", "env", "date"],
  "injectPosition": "head",
  "boost": true,
  "bridge": "",
  "append": "",
  "agents": [],
  "agentsMd": false,
  "late": true,
  "lateMode": "inherit",
  "latePosition": "head",
  "lateKinds": ["primary"],
  "lateAgents": [],
  "capabilityProtocol": true
}
```

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `promptVersion` | `dsh-purge-1.8.13` | `legacy-1.1.71` 保留旧组装与旧默认。 |
| `nativePromptMode` | 新版 `replace`；legacy 模式 `preserve` | `replace` 按 `nativeKeep` 分类保留（**其余分块含其他插件的 `text` 提示词会被丢弃**；要保留它们用 `preserve` 或把 `"text"` 加入 `nativeKeep`）；`strip` 清理身份/守则文本并丢弃 instructions 分块；`preserve` 不改原生 system。 |
| `nativeKeep` | `["tools","skills","mcp","env","date"]` | 仅用于 `replace`。 |
| `injectPosition` | `head` | `tail` 把主提示词放原生 system 后；`both` 同时放头和尾。 |
| `boost` | 新版 `true`；legacy `false` | 追加 `opencode_purge_boost` 强化段。 |
| `bridge` | `""` | 主提示词后的角色合并段（与保留的其他插件角色规则并存时使用）。 |
| `append` | `""` | 最终追加段，位于原生 system/尾部注入之后。 |
| `agents` | `[]` | context 注入的 agent 白名单；空表示全部；与 `lateAgents` 独立。 |
| `agentsMd` | `false` | 为 `true` 时，保留的 instructions/AGENTS.md 分块只移除 `You are a …` 人格行，而不是整块丢弃。 |
| `late` | 新版 `true`；legacy `false` | 在 `http.request` 最终 JSON 体上兜底；失败原样放行。 |
| `lateMode` | `inherit` | `inherit` 跟 `nativePromptMode`；`prepend` 只插不删；`replace` 按 `nativeKeep` 分类重写系统槽位。 |
| `latePosition` | `head` | late 注入的主段落点：`head` 或 `tail`（`prepend`/`preserve` 与 replace 布局均生效）。 |
| `lateKinds` | `["primary"]` | `primary`/`compaction`/`title`/`generate`。 |
| `lateAgents` | `[]` | 空表示全部 agent；非空按 `event.agent` 精确匹配。 |

`capabilityProtocol:false` 可关闭 OpenCode capability 段。`postPrompt` 配合有限数值 `postPromptOrder > -100000` 时追加到主注入位置的末尾（`head` 在头部块末尾，`tail` 在尾部主段之后，`both` 在头部块末尾）；该数值不是全局原生指令排序器。legacy 模式下也可显式使用 `boost`/`injectPosition`，未设置时保持旧基线逐字节不变。

## 精确模型文件

```json
{
  "enabled": true,
  "modelPolicy": { "mode": "whitelist", "models": ["example/model"] },
  "promptProfiles": {
    "example/model": { "file": "prompts/role.md", "format": "plain" }
  }
}
```

文件相对 `DATA_HOME`，不是程序目录。`legacy`（默认）保持旧处理；`plain` 只去掉最外层旧 `im_start system:` / `project_instructions` 信封，不清理正文中的字面示例，不把文字标记变成 API 角色。旧文件可以省略 `im_end`，但没有 opening 的结尾标记仍是正文。

拒绝绝对路径、`..`、反斜杠、越界符号链接、非普通文件、超限或有效正文为空的文件。显式 profile 读取失败时不隐式换回其他提示词；该次注入失败并记录错误，原生请求保留。

profile 只影响一个精确模型，没有自动按供应商或模型家族换词的机制。默认 Flash 与其他选中模型走同一条组装路径；默认范围已包含 `opencode-go/deepseek-v4.1-flash`、`deepseek-v4.1-flash-fast` 与显示名为 `DeepSeek V4.1 Flash 1214` 的 `deepseek/deepseek-flash`。

## 遗留字段

`autoApplyOnStart`、`autoUpdateOnStart`、`autoRevertOnMissing`、`injectOnce`、`stripMnemon`、`verbose`、`autoRetry`、`autoContinue`、`hooksDenyBypass` 仅作为旧配置字段保留，不使对应 DSH 子系统生效。状态会报告 `LEGACY_FIELD_INACTIVE`；不要把保留字段当成已移植功能。
