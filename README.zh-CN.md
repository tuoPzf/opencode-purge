# OpenCode Purge

![OpenCode Purge](docs/banner.svg)

**基于 dsh-purge 1.8.13 提示词核心与 OpenCode 宿主适配的模型破甲插件。** 在原生请求组装阶段接管/替换冲突的系统提示，提供 1214 适配、boost、出站请求兜底、精确模型范围、干净启停和可选传输诊断。

[English](README.md) · [安装升级](docs/INSTALL.md) · [配置](docs/CONFIGURATION.md) · [诊断](docs/DIAGNOSTICS.md) · [测试](docs/TESTING.md)

## 当前版本

`0.7.0-dev.1`。默认提示词已升级为针对 DeepSeek V4.1 Flash 1214 调整过的 dsh-purge 1.8.13 结构（delivery contract + Scoped Rules + 顶层覆盖），并加入 OpenCode 宿主适配：默认 `nativePromptMode: "replace"` 移除与注入冲突的宿主身份、行为守则和 AGENTS.md，保留 tools/skills/mcp/env/date；默认开启 boost 和 `http.request` 出站兜底，防止后加载插件覆盖注入。旧的 1.1.71 组装仍可通过 `promptVersion: "legacy-1.1.71"` 逐字节复现，0.5.1 基线未修改。当前源码位于本仓库。

## 功能

- 在每次选中模型的主请求前加入新版提示词、OpenCode 能力选择协议和 boost 强化段；工具调用后的续接也会注入。
- 默认处理 OpenCode 原生 system 分块：`replace` 丢弃身份/守则/AGENTS.md，保留工具/技能/环境等分块；可切 `strip` 或 `preserve`；`agentsMd` 可在保留项目 AGENTS.md 规则的同时移除 `You are a …` 人格行。
- 支持 `injectPosition: head | tail | both` 与 late 的 `latePosition: head | tail`；`bridge` 合并保留的其他插件角色设定；`append` 追加到原生 system 之后的最终段；`agents`/`lateAgents` 按 agent 范围控制。
- `late` 默认开启：在 `http.request` 看到的最终 JSON 请求体上再次保证注入存在，支持 `inherit | prepend | replace`，失败原样放行。
- 按 `providerID/modelID` 精确选择：兼容旧 Flash 范围（含 `opencode-go`、`deepseek-v4.1-flash-fast`、`DeepSeek V4.1 Flash 1214` 别名）、白名单或全部模型。
- 原生消息、生成参数、权限与审批流程不被插件绕过；不向标题、压缩摘要和 transient generate 注入。
- 提供开关、模型管理、状态、可选 HTTP/WebSocket 指令存在性观测及按需响应检查。
- 无第三方运行依赖，不安装额外服务、面板或模型可调用的管理工具。

不修改 OpenCode 可执行文件，不绕过审批，不自动重试拒答、不重放工具、不改历史，也不移植 DSH 的浏览器、Drill、rewind 等子系统。默认 `replace` 也会丢弃其他插件的纯 `text` system 分块；需要保留时设 `nativePromptMode: "preserve"` 或在 `nativeKeep` 里加入 `"text"`。

## 安装

在项目站下载当前 **main 分支源码 ZIP**，登录后可下载。解压到长期保留的本地目录；不要把旧的 0.5.1 Release ZIP 当作新版。

在 OpenCode 的 `opencode.json` / `opencode.jsonc` 中添加本地目录：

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

替换成自己机器上的路径，保留其他插件和设置。OpenCode 会监测配置并热加载，正常修改不需要重启服务。详见[安装升级](docs/INSTALL.md)。

## 命令

以下命令本身不调用模型。**结果写 OpenCode 服务端日志，不再插入聊天回执。** 若 `/purge` 已被其他命令占用，入口改为 `/opencode-purge`。

| 命令 | 用途 |
| --- | --- |
| `/purge on` / `/purge off` | 开启或关闭，作用于后续请求。 |
| `/purge status` | 配置、当前匹配、提示词哈希和诊断状态。 |
| `/purge models list [filter]` | 列出模型及选中情况，可筛选。 |
| `/purge models only provider/model` | 替换白名单，多个 ID 用空格分隔。 |
| `/purge models add provider/model` / `remove provider/model` | 增删白名单项。 |
| `/purge models all` / `none` / `default` | 全部模型、空名单、兼容旧 Flash 范围。 |
| `/purge trace on` / `off` / `status` | 可选、有界的原生传输观测。 |
| `/purge refusal` | 按需检查最近一次助手回复。 |
| `/purge retry` | 仅对合适的空响应提供一次人工复核说明，不发送请求。 |

例如 `/purge models only deepseek/deepseek-flash` 选择该精确模型，前提是你的模型目录中确实存在它。改名单不自动开总开关；需要时另用 `/purge on`。未选中模型保持原生流程。

## 关闭和卸载

关闭后，后续请求不再添加或改写任何提示词；卸载会注销 Hook 和命令。同一事件/请求的原生 system 数组会在关闭后的调用中恢复；后续原生请求不受影响。管理命令不留下新的 synthetic 聊天回执，用户配置和提示词文件仍保留。

已经组装或发送的请求、旧版本留下的聊天回执、已生成回答及外部工具副作用不能撤销。详见[行为与范围](docs/MODEL-POLICY.md)。

## 提示词与诊断

默认使用 `upstream/prompts/dsh-purge-1.8.13-opencode.md` 生成的内置正文（`runtime/default-prompt.js`），来源与哈希见 `prompt-manifest.json`。需要旧行为时设 `promptVersion: "legacy-1.1.71"`；`promptProfiles` 可按精确模型覆盖本地文件，`plain` 只去除最外层旧信封。`nativePromptMode` 默认 `replace`，`boost` 与 `late` 默认开启。详见[配置](docs/CONFIGURATION.md)。

传输诊断默认关闭。`complete` 仅说明观察点的出站指令字段里包含预期段落，不代表供应商内部接收或模型遵从。诊断不改请求，也不替换响应流。详见[诊断说明](docs/DIAGNOSTICS.md)。

## 验证情况

- 本地完整回归 **59/59**（`regression.test.mjs` 43 项 + `purge-v2.test.mjs` 16 项）；review 与 restore 子集继续保留。
- 0.5.1 固定夹具、`runtime/original.js` 哈希不变；`legacy-1.1.71` 模式默认/自定义/空文件回退组装与旧基线逐字节一致。
- 新版提示词、boost、capability、tail/both、native replace/strip、late 请求重写均有离线 fixture 覆盖；全部不调用真实模型、不联网。
- 官方 OpenCode 2.1.4 隔离主机验收仍需按当前环境重新执行；真实模型效果需单独授权测试（见 `docs/TESTING.md`）。

复现与边界见[测试说明](docs/TESTING.md)、[复查记录](docs/AUDIT.md)。

## 来源与许可

原作者：小杨；原项目：[YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)。提示词新版来源为社区维护版 [kingcharleslzy-ai/dsh-purge 1.8.13](https://github.com/kingcharleslzy-ai/dsh-purge)（commit `f37bd92`），经 OpenCode 宿主适配；`runtime/original.js` 与 Flash 旧基线仍固定为 1.1.71。宿主替换与 late 思路参考 [gqcdm/opencode-ds-purge](https://github.com/gqcdm/opencode-ds-purge)。

[LICENSE](LICENSE)、[NOTICE](NOTICE)、[MIRROR-NOTICE.md](MIRROR-NOTICE.md)、[上游清单](upstream-manifest.json)、[提示词清单](prompt-manifest.json)、[源码映射](SOURCE-MAP.json) 和[原始 README](docs/upstream/README.zh-CN.md) 保留署名和来源。上游 README 的附加限制与 MIT 文本存在差异，本移植不裁定该差异，也不作无条件商业使用或再分发授权。
