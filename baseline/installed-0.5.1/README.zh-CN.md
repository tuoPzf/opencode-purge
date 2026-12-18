<p align="center">
  <img src="docs/banner.svg" alt="opencode-purge" width="720">
</p>

<h1 align="center">⚔️ OpenCode 模型破甲插件（opencode-purge）</h1>

<p align="center"><strong>版本 0.5.1</strong></p>

<p align="center">
  <em>OpenCode 提示词注入层：按模型范围接管每次主请求，组装、开关、诊断都在一个插件里，不装面板、不挂后台。Per-request prompt injection for OpenCode — scoped per model, observable from /purge status.</em>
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

> 提示词正文沿用 dsh-purge 1.1.71（作者 YuJunZhiXue）；请求级注入、模型范围、诊断和打包是本项目的实现，署名见[来源与许可](#来源与许可)。
>
> 只支持 OpenCode **V2**。已验证宿主：Linux / OpenCode **2.0.32**；Windows、macOS 只有单测，宿主集成未验证。
>
> 纯本机、零依赖。不要账号，不要额度，不发对外请求，不留常驻进程。

## 目录

- [这是什么](#这是什么)
- [注入链路](#注入链路)
- [安装](#安装)
- [命令](#命令)
- [提示词与配置](#提示词与配置)
- [一次请求的流程](#一次请求的流程)
- [诊断与限制](#诊断与限制)
- [升级与卸载](#升级与卸载)
- [开发](#开发)
- [发布](#发布)
- [来源与许可](#来源与许可)

---

## 这是什么

**opencode-purge** 是 OpenCode V2 的提示词注入插件：每次主模型请求前组装一段系统提示词，并按当前模型决定这条请求追不追加。开关、名单、诊断、失败处理全在一个插件里，没有第二个宿主，也没有常驻进程。

这不只是「把一段话贴进请求」。注入要挂在正确的生命周期上，范围要按 `providerID/modelID` 精确判定，重复和并发请求不能叠提示词，配置在组装途中变了不能拿旧值发出去，组装不完整时要能当场跳过并看出来。

| 你会用到 | 它做什么 |
|---|---|
| **请求级注入** | 每次主请求前组装：首轮、工具续接、linked 子会话、压缩后的请求 |
| **模型范围** | 全部模型，或精确的 `providerID/modelID` 白名单；不同供应商的同名模型不混在一起 |
| **`/purge` 命令** | `on`、`off`、`status`、`models`、`refusal`、`retry`，都不调用模型 |
| **状态** | 模型命中、最近组装、提示词 SHA-256、脱敏错误；配置坏了也能查 |
| **运行时** | 一个 Hook 加一条命令。没有常驻服务、端口、面板、Worker、RPC、轮询，也没有第三方依赖 |

---

## 注入链路

请求侧全部由本插件实现：挂 OpenCode 的 context Hook，读开关和模型范围，组装、校验、追加。不打宿主二进制，也不写回会话历史。

提示词正文的组装沿用 dsh-purge 1.1.71 的解码与文本处理（固定快照，构建期逐文件校验哈希），出处记在[来源与许可](#来源与许可)。

```text
OpenCode context Hook
  → 读开关和模型范围
  → 组装提示词（内置，或你自己的 prompt-inject.md）
  → 追加进本次请求，原生系统指令与工具不动
```

每次主模型调用都会注入，包括工具续接、linked 子会话和压缩后的普通请求。标题生成、压缩摘要、transient `generate` 不注入。

| 本插件负责 | 说明 |
|---|---|
| 注入时机 | 上面那条生命周期，以及它旁边的排除项 |
| 范围判定 | 全部模型或精确 `providerID/modelID`；供应商命名空间不混用 |
| 一致性 | 重复、并发 Hook 不叠加；组装期间配置变化最多重建一次 |
| 失败处理 | 组装不完整就整条不注入，绝不发半截提示词 |
| 可观测 | `status` 给命中结果、哈希、字节数和脱敏错误 |
| 打包 | 运行时零第三方依赖，一个压缩包落地 |

| 不在这层做的事 | 原因 |
|---|---|
| 宿主补丁、侧栏面板 | OpenCode 有自己的界面和生命周期 |
| 演练台、RPC、回退、自动续跑 | 那属于 DSH 宿主，插件里不再造一套 |
| 挑模型、管账号额度 | 由你的 OpenCode 提供 |
| `Your working directory is {{cwd}}.` | DSH 自动生成的占位句，宿主会给真实目录 |

适配层处理重复 Hook、并发请求、运行时改配置和加载失败。组装完整才提交；关着、模型不匹配、读不出来，这条请求就不带注入发出去。源码对应关系见 [SOURCE-MAP.json](SOURCE-MAP.json)，逐项分析见 [适配审计](docs/AUDIT.md)。

---

## 安装

需要 **OpenCode V2**，且宿主本身已经能正常调用目标模型。

### 1. 下载解压

从 [Releases](https://github.com/tuoPzf/opencode-purge/releases/latest) 下 `opencode-purge-0.5.1.zip`，用同页 `SHA256SUMS.txt` 校验。

```sh
mkdir -p "$HOME/.local/share/opencode-purge"
unzip opencode-purge-0.5.1.zip -d "$HOME/.local/share/opencode-purge"
sha256sum -c SHA256SUMS.txt
```

目录里应该直接是 `package.json`、`index.js`、`adapter/`、`runtime/`。没有 `npm install` 这一步，运行时零第三方依赖。Windows 一样，例如 `C:/Users/<your-user>/AppData/Local/opencode-purge`。

### 2. 加进配置

在 `~/.config/opencode/opencode.jsonc` 已有的 `plugins` 数组里加一条：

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

换成真实绝对路径，别的插件照留。`package` 放程序，`home` 放提示词、开关和模型范围；升级只换 `package`。

按项目装，就写进项目自己的 `opencode.json(c)`。多个项目要共用一套开关和名单，`home` 必须写同一个绝对路径。设了 `XDG_CONFIG_HOME`，以宿主实际配置位置为准。

也可以走插件命令：

```sh
opencode plugin add 'github:tuoPzf/opencode-purge#v0.5.1'
```

不指定 `home` 时，数据落在各工作目录的 `.opencode/opencode-purge`。

### 3. 选模型并开启

```text
/purge models list
/purge models only opencode/deepseek-v4.1-flash-free
/purge on
```

模型标识以你自己的目录为准。新装默认**关闭**；改名单不会顺手打开开关。没配显式范围时，保留原来那套保守的 Flash 规则。

### 确认装上了没有

- `/purge status` 能应答。命令不存在，就是插件没加载起来，去看原生插件日志。
- `loaded`、`pluginVersion`、`hostVersion` 跟你装的那版对得上。
- `configValid: true`，`currentModel` 是你真的选中的模型。
- 正常发一次任务，`modelMatches` 变 true，`lastInjection` 有内容。还没发请求时 `lastInjection: null` 是正常状态。

2.0.32 的回执走 `resume:false`，先进 pending inbox。客户端没即时显示时：

```sh
opencode api get /api/session/<sessionID>/inbox
```

---

## 命令

```text
/purge on                              开启；兼容 apply
/purge off                             关闭；兼容 revert
/purge status                          配置、模型命中、最近组装和错误

/purge models list [过滤词]             列出或搜索模型目录
/purge models all                      全部模型，含以后新增的
/purge models only provider/model ...   替换白名单
/purge models add provider/model ...    增加条目
/purge models remove provider/model ... 移除条目，离线模型也能删
/purge models none                     清空白名单
/purge models default                  恢复保守的 Flash 范围

/purge refusal                         按需检查最近回复的拒答线索
/purge retry                           空回复的人工复核说明，不发任何请求
```

ID 区分大小写，可以带 `/`。`only` 和 `add` 会对着当前目录校验，有一个未知 ID 整个操作就失败。不支持通配符。全部模式下先 `only` 或 `none` 转回白名单，再增删条目。

`[x]` 表示已选中，不表示开关已开。管理操作受原生 `read` / `edit` 权限约束。`purge` 名字被占了，命令会注册成 `/opencode-purge`。

一次选免费 Flash、DeepSeek 1017 和 Pro：

```text
/purge models only opencode/deepseek-v4.1-flash-free deepseek/deepseek-flash deepseek/deepseek-v4-pro
```

---

## 提示词与配置

```text
<home>/
├── prompt-inject.md
└── opencode-purge/
    └── opencode-config.json
```

`prompt-inject.md` 是可选的自己写的提示词。没有或全空就用内置原文，上限 512 KiB，改完在下一次主请求生效，插件不会覆盖你的内容。

0.5.0 及更早写下的配置在 `<home>/dsh-purge/` 里，仍然会读；下一次写入落到 `<home>/opencode-purge/`。插件不替你复制、搬移或删除旧文件。

最小配置，并进 `opencode-config.json`：

```json
{
  "enabled": true,
  "modelPolicy": {
    "mode": "whitelist",
    "models": ["opencode/deepseek-v4.1-flash-free"]
  }
}
```

上限 64 KiB，`capabilityProtocol`、`postPrompt`、`postPromptOrder` 继续兼容。配置或提示词读不出来就跳过注入，不自动修，也不顺手放大到全部模型。[默认关闭模板](examples/opencode-config.json) 可以直接拿来起步。

---

## 一次请求的流程

```mermaid
flowchart TD
  A["主模型请求"] --> B{"总开关开着?"}
  B -->|否| Z["不加注入"]
  B -->|是| C{"当前模型命中范围?"}
  C -->|否| Z
  C -->|是| D{"配置读得出来?"}
  D -->|否| Z
  D -->|是| E["组装原提示词<br/>有自定义就用自己的"]
  E --> F{"组装完整?"}
  F -->|否| Z
  F -->|是| G["作为一段文本追加<br/>原生系统段、工具、审批不动"]
  G --> H["请求发出"]
```

组装期间配置变了，最多重建一次；一直变就跳过这条请求，不拿旧开关发出去。卸载时 Hook 和命令一起撤掉，内存里的观测清空。

---

## 诊断与限制

| 现象 | 去哪看 |
|---|---|
| 找不到命令 | 原生插件加载日志；试试 `/opencode-purge` |
| 开着但没注入 | `status` 里的 `modelMatches`、`lastAttempt` |
| 配置或提示词加载失败 | `lastError` 的固定错误码、阶段和原因 |
| 改完提示词哈希不一样 | `prompt` 是当前预览，`lastInjection` 是当时真发出去的那份 |

`status` 不打印提示词正文、会话内容和原始异常。观测只在内存里，按加载实例算，重载就清空；插件不会翻旧聊天假装「最近注入成功」。

`injected` 只表示 Hook 把这一段组装好了，不代表供应商收下了、模型照做了，或者某个限制解除了。`refusal` 只读最近一条回复：原生 `content-filter` 标记照实标，纯文字线索只算 `unknown`。`retry` 只对「没工具、没报错、没文字就结束」的空回复给一次人工复核说明，不重试、不改写任务、不重放工具。

- 提示词会吃输入 Token，注入的请求越多花得越多。
- 不同模型、不同供应商效果不一样。组装成功不等于模型照做。
- 不提供模型、账号或额度，供应商那边的限制原样保留。

---

## 升级与卸载

- **升级**：解压到新的程序目录，`package` 指过去，继续用原来的 `home`。
- **关闭**：`/purge off`，后续不再注入，配置和提示词留着。
- **卸载**：从 `plugins` 里删掉那条，Hook 和命令自动注销，用户数据不删。
- **回退**：`package` 指回上一版目录，还是同一个 `home`。

关闭和卸载不撤回已经发出去的请求、产生的费用、历史回答和已完成的工具操作。

---

## 开发

Node.js ≥22.13。

```sh
npm ci --ignore-scripts
npm test
npm run test:integration
```

34 项单测覆盖范围控制、配置持久化、重入、并发、错误恢复和拒答误判。24 项集成跑固定的 Linux / OpenCode 2.0.32，独立 HOME 和数据库：工具续接、linked 子会话、压缩、模型切换、会话恢复、卸载。假供应商走 loopback，不要真模型账号。

`scripts/build.mjs` 会重算所有上游文件哈希，重新生成 `runtime/original.js` 和 `SOURCE-MAP.json`；任何一个被改动，CI 直接失败。原始组装结果另有一份黄金哈希基准。

[CI](https://github.com/tuoPzf/opencode-purge/actions) 跑 Linux、Windows、macOS 单测，加 Linux 固定宿主集成。Windows/macOS 单测绿了，不代表那两个宿主已验证。

---

## 发布

Releases 里的文件统一按 `<仓库名>-<package 版本号>.<扩展名>` 命名：

| 文件 | 是什么 |
|---|---|
| `opencode-purge-0.5.1.zip` | 插件程序，内容和 `package.json` 的 `files` 列表一致 |
| `SHA256SUMS.txt` | 那个 zip 的 SHA-256，解压前先验 |
| `verification.json` | 版本、上游提交、宿主、测试数量、CI 记录、包名和哈希 |

发版：改 `package.json` 版本号，中文在前、英文在后写进 `releases/RELEASE-NOTES-<n>.md`，按 `files` 列表打 zip，刷新两个校验文件，打 `v<版本号>` 标签，三个文件一起上传。版本号就是约定，同一个版本号再上传不算新包。

本版说明：[RELEASE-NOTES-0.5.1.md](releases/RELEASE-NOTES-0.5.1.md)。完整变更：[CHANGELOG.md](CHANGELOG.md)。

---

## 来源与许可

| 项 | 来源 |
|---|---|
| 原作者 | YuJunZhiXue；提交署名“叫我小杨同学”，LICENSE 署名“小杨” |
| 原项目 | [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) |
| OpenCode 适配与实现 | [tuoPzf/opencode-purge](https://github.com/tuoPzf/opencode-purge) |

基线是 dsh-purge **1.1.71**（`6c1d638d...`）。[LICENSE](LICENSE) 是原 MIT 正文，一字未改；原中英文 README 和镜像声明原样留在 `docs/upstream/` 与 [MIRROR-NOTICE.md](MIRROR-NOTICE.md)。提示词正文与组装逻辑沿用上游快照；请求侧适配、范围判定、诊断和打包是本项目的实现。完整来源链见 [NOTICE](NOTICE)。
