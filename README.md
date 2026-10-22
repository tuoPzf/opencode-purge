# ⚔️ OpenCode Purge · 模型破甲

**把 dsh-purge 的提示词能力接入 OpenCode，继续使用原生 Agent 工作流。**

OpenCode Purge 是面向 OpenCode V2 的模型破甲提示词插件。选好模型、开启插件，提示词就会随每次 Agent 请求自动组装；不用换聊天入口，也不用每轮手动粘贴。

[安装](#安装) · [命令](#命令) · [更新记录](CHANGELOG.md) · [诊断文档](docs/DIAGNOSTICS.md) · [下载](https://github.com/tuoPzf/opencode-purge/releases/latest)

基于 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)，fork 自 [ZhekaiZheng 镜像](https://github.com/ZhekaiZheng/dsh-purge)。原作者为 **YuJunZhiXue（叫我小杨同学 / 小杨）**。本项目维护 OpenCode 适配，不主张原提示词与核心代码原创；与 DeepSeek、OpenCode 官方无隶属关系。

## 在 OpenCode 中使用

```text
/purge models list
/purge models only opencode/deepseek-v4.1-flash-free
/purge on
```

之后照常选择模型、发送任务。新会话、已有会话、工具调用后的续接请求都走同一条注入链路。需要暂停时用 `/purge off`，不必卸载插件。

- **模型由你选择。** 精确白名单或全模型模式；支持命名空间模型 ID，不混淆不同供应商的同名模型。免费 Flash、DeepSeek 1017、Pro 等使用宿主目录中的实际标识。
- **状态可以检查。** `/purge status` 显示当前模型是否命中、最近一次组装结果、提示词哈希和错误原因。配置损坏也能查，不靠询问模型“是否生效”来判断。
- **沿用原生能力。** AGENTS.md、工具定义、审批、Skills、MCP 和子代理仍由 OpenCode 管理。
- **没有常驻附加服务。** 零第三方运行时依赖，一个 context Hook、一个管理命令；无面板、Worker、额外端口或后台轮询。

## 为 OpenCode 做了哪些适配

保留的是 dsh-purge 的内置提示词、解码和文本处理链；接入方式围绕 OpenCode 的请求生命周期重新设计。

```text
OpenCode context Hook
  → 读取开关与模型范围
  → 原 dsh-purge 提示词组装
  → 加入本次请求，保留原生系统指令与工具
```

注入发生在每次主模型调用前，包含工具续接、linked 子会话和压缩后的普通请求；标题生成、压缩摘要和 transient generate 不注入。内容不写回会话历史。

适配层处理重复 Hook、并发请求、运行时配置变化和加载失败。只有完整组装成功后才提交；关闭、模型不匹配或读取失败时不追加提示词。原版自动生成的 DSH 工作目录占位段被移除，OpenCode 自己提供真实工作目录。

DSH 的二进制补丁、面板、Drill、RPC、历史回退和自动续跑调度器不在移植范围内。这里使用 OpenCode 原生 Harness，而不是在插件里再装一套宿主。源码对应关系见 [SOURCE-MAP.json](SOURCE-MAP.json)，逐项分析见 [适配审计](docs/AUDIT.md)。

## 安装

需要 **OpenCode V2**，且宿主已经能正常调用目标模型。已验证的真实宿主环境为 **Linux / OpenCode 2.0.32**；Windows、macOS 通过单元测试，其宿主集成及其他 OpenCode 版本尚未验证。

### 1. 下载并解压

从 [Release](https://github.com/tuoPzf/opencode-purge/releases/latest) 下载 `.tgz`，使用同页 `SHA256SUMS.txt` 校验。Linux/macOS 示例：

```sh
mkdir -p "$HOME/.local/share/opencode-purge"
tar -xzf dsh-purge-opencode-1.1.71-opencode.5-diagnostics.tgz \
  -C "$HOME/.local/share/opencode-purge" --strip-components=1
```

发行包沿用 `dsh-purge-opencode` 包名。解压目录应直接包含 `package.json`、`index.js`、`adapter/` 和 `runtime/`，无需 `npm install`。

### 2. 加入 OpenCode 配置

在 `~/.config/opencode/opencode.jsonc` 的现有 `plugins` 数组中添加：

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

替换为实际绝对路径，保留其他插件和配置。`package` 放程序，`home` 放提示词、开关与模型范围；升级时只换程序目录。

Windows 路径可写成 `C:/Users/<your-user>/...`。设置了 `XDG_CONFIG_HOME` 时，以宿主实际配置位置为准。项目内安装可使用项目的 `opencode.json(c)`；多个项目要共享开关与名单，指定同一个绝对 `home`。

也可以使用 [OpenCode 插件命令](https://opencode.ai/v2/docs/plugins)：

```sh
opencode plugin add 'github:tuoPzf/opencode-purge#v1.1.71-opencode.5-diagnostics'
```

不指定 `home` 时，数据位于各工作目录的 `.opencode/dsh-purge`。Git 安装可克隆本仓库并将目录填入 `package`；仓库包含构建后的运行文件。

### 3. 选择模型并开启

```text
/purge models list
/purge models only opencode/deepseek-v4.1-flash-free
/purge on
```

模型标识以你的目录为准。首次安装默认关闭，修改名单不会自动开启；不配置显式范围时，保留原有的保守 Flash 匹配规则。

正常发送一次任务后，可用 `/purge status` 检查 `modelMatches`、`lastAttempt` 与 `lastInjection`。`injected` 表示 Hook 已完成组装，不代表模型一定遵从提示词。刚加载而没有请求时，`lastInjection:null` 是正常状态。

**回执显示：**管理命令不调用模型。OpenCode 2.0.32 的 `resume:false` 回执先进入 pending inbox；客户端没有即时显示时，可用 `opencode api get /api/session/<sessionID>/inbox` 查看最新 `payload.text`。详见 [诊断文档](docs/DIAGNOSTICS.md)。

## 命令

```text
/purge on                              开启；兼容 apply
/purge off                             关闭；兼容 revert
/purge status                          配置、模型匹配、最近组装和错误

/purge models list [filter]            列出或搜索模型
/purge models all                      选择全部模型，含未来新增模型
/purge models only provider/model ...  替换白名单
/purge models add provider/model ...   增加条目
/purge models remove provider/model ... 移除条目，含离线模型
/purge models none                     清空名单
/purge models default                  恢复保守 Flash 范围

/purge refusal                         按需检查最近回复的拒答线索
/purge retry                           空响应的人工复核说明，不发送请求
```

ID 区分大小写，模型 ID 可含 `/`。`only/add` 校验当前目录，未知 ID 使整个操作失败；不支持通配符。全部模式下先用 `only` 或 `none` 转回白名单，再增删条目。

`[x]` 表示已选中，不表示开关已开启。管理操作受原生 read/edit 权限约束；`purge` 名称被占用时使用 `/dsh-purge`。

例如，同时选择免费 Flash、DeepSeek 1017 和 Pro：

```text
/purge models only opencode/deepseek-v4.1-flash-free deepseek/deepseek-flash deepseek/deepseek-v4-pro
```

完整配置与别名规则见 [模型范围](docs/MODEL-POLICY.md)。

## 提示词与配置

```text
<home>/
├── prompt-inject.md
└── dsh-purge/
    └── opencode-config.json
```

`prompt-inject.md` 是可选自定义提示词，缺失或空白时使用原内置文本。文件上限 512 KiB，修改在下一次主请求读取，不自动覆盖用户内容。

最小配置示例，合并到 `opencode-config.json`：

```json
{
  "enabled": true,
  "modelPolicy": {
    "mode": "whitelist",
    "models": ["opencode/deepseek-v4.1-flash-free"]
  }
}
```

配置上限 64 KiB，兼容 `capabilityProtocol`、`postPrompt` 和 `postPromptOrder`。配置或提示词不可读时跳过注入，不自动修复或扩大模型范围。[默认关闭模板](examples/opencode-config.json) 可用于初始配置。

## 诊断与限制

| 情况 | 查看位置 |
| --- | --- |
| 找不到命令 | 检查原生插件加载日志，或尝试 `/dsh-purge` |
| 已开启但没有注入 | `status` 中的 `modelMatches`、`lastAttempt` |
| 配置或提示词加载失败 | `lastError` 的固定错误码与原因 |
| 修改提示词后哈希不同 | `prompt` 是当前预览，`lastInjection` 是最近实际组装 |

状态不输出完整提示词、会话正文或原始异常。观测记录在插件重载后清空；命令回执仍由原生 inbox/会话机制管理，可能进入后续上下文。

`refusal` 只读取当前会话最近回复：原生 `content-filter` 会明确标记，文字线索只标为 `unknown`，不把疑似拒答当成定论。`retry` 仅对无工具调用、无错误且正常结束的空回复提供一次人工复核说明，不自动重试、改写任务或重放工具。规则、次数限制和错误码见 [诊断文档](docs/DIAGNOSTICS.md)。

插件不提供模型、账号或额度，也不解除供应商限制。提示词会增加输入 Token；不同模型的效果需要分别评估，不能用请求组装测试代替效果测试。

## 升级与卸载

- **升级：**解压到新程序目录，更新插件路径，继续使用原 `home`。
- **关闭：**`/purge off`，停止后续注入，保留配置与提示词。
- **卸载：**从 `plugins` 移除条目，注销 Hook 和命令，用户数据不自动删除。
- **回退：**将插件路径指回此前版本的程序目录，继续使用同一个 `home`。

关闭和卸载不撤回已发送的请求、费用、历史回答或已完成的工具操作。

## 开发

需要 Node.js ≥22.13。

```sh
npm ci --ignore-scripts
npm test
npm run test:integration
```

34 项单测覆盖范围控制、配置持久化、重入、并发、错误恢复和拒答误判。24 项 Linux / OpenCode 2.0.32 集成覆盖真实工具续接、linked 子会话、压缩、模型切换、会话恢复与卸载。集成使用独立 HOME/数据库和 loopback 模拟供应商，不需要真实模型账号。

[CI](https://github.com/tuoPzf/opencode-purge/actions) 运行 Linux、Windows、macOS 单测及 Linux 固定版宿主集成。Windows/macOS 单测通过不代表其真实宿主集成已验证。

`upstream-manifest.json` 固定上游文件 SHA-256；构建从原源码生成 `runtime/original.js` 和 `SOURCE-MAP.json`。原始组装结果另有黄金哈希基准。

## 来源与许可

| 项目 | 来源 |
| --- | --- |
| 原作者 | [YuJunZhiXue](https://github.com/YuJunZhiXue)；提交署名“叫我小杨同学”，LICENSE 署名“小杨” |
| 原项目 | [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)，核查时不可访问 |
| 镜像存档者 | [mmparko/dsh-purge](https://github.com/mmparko/dsh-purge)，依据原镜像声明 |
| Fork 来源 | [ZhekaiZheng/dsh-purge](https://github.com/ZhekaiZheng/dsh-purge) |
| OpenCode 适配 | [tuoPzf/opencode-purge](https://github.com/tuoPzf/opencode-purge) |

源码基线为 dsh-purge **1.1.71**，镜像提交 [`033e6bd`](https://github.com/ZhekaiZheng/dsh-purge/commit/033e6bd1e0f101352b39075ecd0d758ffef26b76)，对应原上游快照 `6c1d638d1bdcc45ede50fc30249c753d58122a51`。完整来源见 [NOTICE](NOTICE)。

[LICENSE](LICENSE)、[镜像声明](MIRROR-NOTICE.md)、原始 [中文](docs/upstream/README.zh-CN.md) / [英文 README](docs/upstream/README.md) 保留原文。LICENSE 为 MIT，原 README 与镜像声明另有署名、非营利、商业售卖及用途限制；使用和再分发前请一并阅读。本项目不裁定这些表述间的法律差异，仅用于合法合规的个人使用与授权研究。
