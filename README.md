# ⚔️ OpenCode Purge · 模型破甲

**OpenCode 模型破甲插件：保留 dsh-purge 原提示词核心，针对 OpenCode 原生 Harness 定制，而非机械照搬 DSH 功能。**

基于原版提示词与处理代码的独立插件，可选择 **OpenCode 免费 DeepSeek V4.1 Flash、DeepSeek V4.1 Flash 1017、DeepSeek V4 Pro** 等宿主可用模型。开启后，在选定模型的新旧会话中直接使用，不需要专用会话、侧栏或每次手动粘贴提示词。自动测试验证请求组装与隔离，不代表这些真实模型的破甲效果已逐一验证。

> 当前版本 **`1.1.71-opencode.5-diagnostics`**：在保留提示词核心、全模型/白名单与旧配置的基础上，升级状态诊断、防重入、并发和错误恢复。与 `.4-models` 的完整差异见 [更新记录](CHANGELOG.md)。

### 为什么是 OpenCode 定制版

- 使用官方逐请求 context Hook，适配工具续接、linked 子会话、压缩后和会话恢复，不移植 DSH 二进制补丁。
- 直接沿用 OpenCode 的工具、审批、Skills、MCP 与子代理；不另造面板、权限系统或自动续跑调度器。
- 新增配置损坏也能使用的状态诊断、注入哈希和脱敏错误；修复重复注入与配置切换竞态。
- 拒答检查仅按需报告，不确定即 unknown；人工复核不自动发送、不重放工具、不重复规避服务端限制。
- 原作者署名、来源链与提示词处理核心保留；定制的是宿主适配和可靠性，不冒充原提示词原创。

> **原作者：[YuJunZhiXue（叫我小杨同学 / 小杨）](https://github.com/YuJunZhiXue)**；原项目：[YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)。原仓库目前不可访问，本仓库实际 fork 自 [ZhekaiZheng/dsh-purge 镜像](https://github.com/ZhekaiZheng/dsh-purge)。**原提示词和核心代码不是我们原创；本项目也不是 DeepSeek 或 OpenCode 官方插件。** 完整来源链、原始声明和许可见下文。

OpenCode Purge is a model jailbreak prompt plugin for OpenCode, ported from the original dsh-purge source. Supports OpenCode's free DeepSeek Flash and DeepSeek Flash 1017 / Pro, without a separate chat or panel. Unofficial port; native approvals remain enforced.

## 功能与边界

- **任意新旧会话直接用**：在已加载插件的目录中，选择名单里的模型，下一次主请求自动加入原提示词；不需要专用会话、面板或手动粘贴。
- **全模型 / 白名单两种模式**：匹配 `providerID/modelID`，不混淆不同供应商的同名模型，支持搜索、只选、增加、移除和清空。
- **总开关独立**：修改名单不会自动开启。总开关关闭或名单为空时不注入。
- **可诊断**：`status` 查看加载/配置/模型匹配、最近组装结果与哈希、脱敏错误码；坏配置时仍能查看原因。只证明 Hook 组装，不保证模型效果。
- **按需检查**：`refusal` 只读检查原生 content-filter / 不确定文字线索；`retry` 最多给出一次空响应的人工复核说明，**不会发送请求或重放工具**。没有后台检测或自动拒答重试。
- **轻量**：零第三方运行时依赖；一个 context hook、一个用户命令，没有 Worker、子进程、端口、后台轮询、模型工具、自动重试或自动续跑。
- **不改宿主**：保留原生 system、AGENTS.md、工具、Skills、MCP、模型设置、审批与历史。不打 ASAR/二进制补丁，不改网络路由。
- 只对会话的主模型请求（含工具续接、linked 子会话、压缩后的普通请求）添加原提示词；标题、压缩摘要和 transient generate 不注入。原提示词核心不改，不重复注入同一 Hook 对象。

不提供账号、API Key、免费额度或模型。不绕过审批、计费、配额和供应商限制；模型可用性/免费政策可能变化，提示词仍增加输入 Token。不同模型的实际效果需要分别验证。

## 环境要求

- **OpenCode V2**，已在未修改的 **2.0.32** 上验收；不是 V1 插件，未保证其他版本兼容。
- OpenCode 已能正常调用你要选择的模型。本插件不会修复账号、供应商连接或协议问题。
- 程序目录与可写的私有数据目录分开。普通运行无需 npm install；源码开发需要 **Node.js ≥22.13** 和 npm。
- 本轮真实宿主验收为 **Linux / OpenCode 2.0.32 / Node 22.23.3**；Windows/macOS 已通过单测，但其真实宿主集成及其他宿主版本尚未验收。

## 安装

### 推荐：Release 运行包

1. 在 [最新 Release](https://github.com/tuoPzf/opencode-purge/releases/latest) 下载 `.tgz`，用同页 `SHA256SUMS.txt` 校验。当前发行包名沿用 `dsh-purge-opencode`，重命名不影响安装和 `/purge` 命令。
2. 解压到固定程序目录，例如 Linux/macOS：

   ```sh
   mkdir -p "$HOME/.local/share/opencode-purge"
    tar -xzf dsh-purge-opencode-1.1.71-opencode.5-diagnostics.tgz \
     -C "$HOME/.local/share/opencode-purge" --strip-components=1
   ```

   系统解压工具也可以。最终目录应直接有 `package.json`、`index.js`、`adapter/` 和 `runtime/`；**不要只复制 index.js 或删除许可证**。

3. 编辑全局 `~/.config/opencode/opencode.jsonc`，将条目**加入原有 `plugins` 数组**，保留其他设置：

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [{
       // 换成你的绝对路径，不要照抄 <your-user>。
       "package": "/home/<your-user>/.local/share/opencode-purge",
       "options": {
         "home": "/home/<your-user>/.local/state/opencode-purge"
       }
     }]
   }
   ```

   Windows 通常使用 `%USERPROFILE%\.config\opencode\opencode.jsonc`，路径可写成 `C:/Users/<your-user>/...`。若设置了 `XDG_CONFIG_HOME`，以 OpenCode 实际配置目录为准。`package` 是程序目录，`home` 是私有数据目录，升级时不要覆盖数据目录。

4. 配置自动加载后，先列出目录中的模型，选择白名单，再开启：

   ```text
   /purge models list
   /purge models only opencode/deepseek-v4.1-flash-free
   /purge on
   /purge status
   ```

5. 在同一新旧会话里选择已加入名单的模型，正常发送授权任务，再 `/purge status`：`modelMatches:true`、`lastAttempt.outcome:injected` 和 `lastInjection` 的哈希表示本插件已完成组装；刚安装而未请求时 `lastInjection:null` 正常。

命令使用官方 `resume:false` synthetic 回执，**不调用模型**。在 2.0.32 中回执先进入 pending inbox；客户端未即时显示时，用 `opencode api get /api/session/<sessionID>/inbox` 查看最新 `payload.text`。不要为了看状态启动一次无意义模型调用；详见 [诊断说明](docs/DIAGNOSTICS.md)。

首次安装状态文件缺失时**默认关闭**。缺少显式模型范围时仍采用保守的 Flash 兼容范围，不会因安装/升级而全开。无需 API 密码、serverURL、MCP 服务或额外端口。若没有 `/purge`，先检查插件加载错误，不要直接删配置或重启共享服务。

### Git 安装

```sh
git clone https://github.com/tuoPzf/opencode-purge.git
```

将克隆目录的绝对路径填入 `package`；仓库已包含构建后的运行 JS，正常使用无需 build。

也可按 [OpenCode V2 插件文档](https://opencode.ai/v2/docs/plugins) 使用：

```sh
opencode plugin add 'github:tuoPzf/opencode-purge#v1.1.71-opencode.5-diagnostics'
```

不指定 `home` 时，数据默认在各工作目录的 `.opencode/dsh-purge`。若要跨项目共享开关和名单，推荐前面的 object 配置，显式指定同一个绝对 `home`。仅需单个项目使用时，将条目放进该项目的 `opencode.json(c)`；全局加载仍尊重项目/系统的显式禁用策略。

## 模型白名单与命令

```text
/purge on                            开启；兼容 apply
/purge off                           关闭；兼容 revert
/purge status                        加载、配置、当前模型匹配、最近组装/哈希、脱敏错误
/purge refusal                       按需只读检测；不确定即 unknown
/purge retry                         一次人工复核说明，不自动重试/发送/重放工具
/purge models                        查看范围与模型目录
/purge models list flash             按标识/名称搜索
/purge models all                    全部会话模型，包括未来新增模型
/purge models only provider/model ... 只选择这些模型，替换完整名单
/purge models add provider/model ...  增加白名单条目
/purge models remove provider/model ... 移除条目
/purge models none                   清空名单，不改总开关
/purge models default                恢复保守 Flash 兼容范围
```

### 例：免费 Flash + DeepSeek 1017 + DeepSeek Pro

确认这三个模型都出现在你的目录中后：

```text
/purge models only opencode/deepseek-v4.1-flash-free deepseek/deepseek-flash deepseek/deepseek-v4-pro
/purge on
```

| 示例 | 精确标识 |
| --- | --- |
| OpenCode 免费 Flash | `opencode/deepseek-v4.1-flash-free` |
| DeepSeek Flash 1017 | `deepseek/deepseek-flash` |
| DeepSeek Pro | `deepseek/deepseek-v4-pro` |

这不是硬编码的支持列表；其他模型使用目录里的实际标识即可。`[x]` 表示已选中，不代表总开关已开启。ID 区分大小写，可能包含 `/`，请完整复制，不用显示名称代替。`only/add` 拒绝未知 ID、整个操作失败时不部分保存；`remove` 可删除离线条目。重复条目去重，不支持 `provider/*` 或正则；全部模式须明确使用 `models all`。

全部模式下，先用 `only ...` 或 `none` 明确转成白名单，再 `add/remove`，不会偷偷生成当前目录快照。命令本身不调用模型，照常受原生 read/edit 权限约束；`purge` 被占用时改用 `/dsh-purge`。

更详细的配置、别名和兼容规则见 **[模型范围说明](docs/MODEL-POLICY.md)**。

### 最小私有配置

也可以将以下内容合并进 `<home>/dsh-purge/opencode-config.json`，不要覆盖原有无关字段：

```json
{
  "enabled": true,
  "modelPolicy": {
    "mode": "whitelist",
    "models": ["opencode/deepseek-v4.1-flash-free"]
  }
}
```

使用你的模型目录中的真实标识。安全的默认关闭模板见 [examples/opencode-config.json](examples/opencode-config.json)，不包含任何账号或密钥；诊断无需额外配置。拒答检查只在手动调用命令时运行，不需打开后台功能。

## 常见排查

| 现象 | 处理 |
| --- | --- |
| 没有 `/purge` | 试 `/dsh-purge`；检查原生插件列表/加载日志和完整 package 路径；不要先删配置或重启共享服务 |
| 开启后不注入 | 查 enabled、modelMatches、lastAttempt；只改名单不会启用插件，刚重载的历史注入记录会清空 |
| 配置损坏 | status 仍报告 CONFIG_PARSE / POLICY_INVALID；先备份再修正 JSON，插件不会扩大范围或自动覆盖 |
| 提示词失败 | PROMPT_READ / PROMPT_TOO_LARGE；修复读取权限/512 KiB 上限，下一请求恢复 |
| “状态成功”但模型仍拒绝 | 成功只代表 Hook 组装；不代表供应商解除限制，不做重复规避式重试 |

完整字段、错误码、回执可见性、人工复核限制和恢复方法见 **[诊断与排障](docs/DIAGNOSTICS.md)**。

## 数据、自定义、关闭与卸载

```text
<home>/
├── prompt-inject.md                 # 可选自定义原提示词
└── dsh-purge/
    └── opencode-config.json          # enabled + modelPolicy
```

- 提示词文件不存在/空白时使用原内置文本，不自动覆盖用户文件。保存自定义提示词后，下次主请求读取，上限 512 KiB。
- 配置/名单损坏、超限或读取失败时不注入，不自动修复或扩大范围。兼容 `capabilityProtocol`、`postPrompt`、`postPromptOrder`。
- 多个目录共用同一个 `home` 时状态共享；程序目录与私有数据目录不要混放，不要提交账号配置或私人提示词。
- **关闭**：`/purge off` 停止后续注入、清掉提示词缓存；保留轻量 hook/命令便于再开启。
- **升级**：使用新程序目录，只更新插件路径，保留数据；按配置监听自动加载，不自动重启宿主。
- **卸载**：从配置移除本插件条目，自动注销 hook/命令；用户数据不自动删除。
- **回到稳定版**：把插件路径换回原稳定版程序目录，保留相同 `home`。新版没有破坏性配置迁移；只有主动调用 retry 才在官方插件 storage 保存无正文的说明次数标记，不直接访问宿主数据库。
- **不能倒退的部分**：已发请求、历史回答、费用和实际文件操作不会因关闭/卸载消失。不会擅自清历史、回滚工作区。ESM 模块由宿主管理，不承诺关闭后强制回收每个字节。

## 与原版的差异

保留原默认提示词、解码函数、`rewritePromptAssembly` 和相关文字处理，不另写类似提示词冒充原版。仅做 OpenCode 接口适配与模型选择。

移除原 React 面板、RPC、Drill/附带 Skills、服务器/扫描管理、子代理调度、历史回退、重试/续跑、Worker 与 API 鉴权。原网络目标卡 `ownServerNote` 在适配边界返回空串，不发现 DSH_HOME 或读取服务器登记。不将宿主段落交给 DSH 清洗器，不移植其二进制补丁。完整边界记录在 `SOURCE-MAP.json`。

| 使用体验 | dsh-purge 原版 | OpenCode Purge |
| --- | --- | --- |
| 启用 | DSH profile + 面板应用宿主补丁，可能需重启 | 原生插件 + 选模型 + on，无宿主补丁 |
| 规则 / Skills / 子代理 | DSH 面板/原生 DSH 集成 | 沿用 OpenCode 原生 Harness，不重复注册 |
| 确认生效 | 补丁列表、宿主路径、面板 | 脱敏状态、当前模型匹配、最近 Hook 哈希 |
| 重试 / 回退 | 原 DSH continue-retry / rewind | 不做自动重放；按需检查、人工复核，保留宿主原生操作 |
| 卸载恢复 | 需要还原已应用补丁 | 移除插件条目，保留用户数据 |

**保留源码不等于能力生效**：phase1 补丁、红队角色卡和宿主 persona 清洗等并未在 OpenCode 执行。[完整证据审计](docs/AUDIT.md) 列出实际调用、未实现功能和 API 限制。

## 原作者、来源与许可

| 层级 | 来源 |
| --- | --- |
| **原作者** | [YuJunZhiXue](https://github.com/YuJunZhiXue)，提交署名“叫我小杨同学”，LICENSE 署名“小杨” |
| **原仓库** | [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)，核查时返回 404，仍保留原链接 |
| 镜像存档者 | [mmparko/dsh-purge](https://github.com/mmparko/dsh-purge)，依据原 `MIRROR-NOTICE.md` |
| **实际 fork 来源** | [ZhekaiZheng/dsh-purge](https://github.com/ZhekaiZheng/dsh-purge) |
| 移植维护 | [tuoPzf/opencode-purge](https://github.com/tuoPzf/opencode-purge)，不主张原代码/提示词原创 |

原版 **1.1.71**；原上游快照 `6c1d638d1bdcc45ede50fc30249c753d58122a51`，使用镜像提交 [`033e6bd1e0f101352b39075ecd0d758ffef26b76`](https://github.com/ZhekaiZheng/dsh-purge/commit/033e6bd1e0f101352b39075ecd0d758ffef26b76)。镜像相对原快照只增加说明。原作者提交历史保留用于溯源；本仓库仅提供当前 OpenCode 发行版本，不再保留旧发行下载/标签入口。

原始 [LICENSE](LICENSE)、[镜像说明](MIRROR-NOTICE.md)、[原中文 README](docs/upstream/README.zh-CN.md) 和 [原英文 README](docs/upstream/README.md) 原样保留。镜像说明是备份时的历史记录，不表示本精简版包含其全部原功能。

原 LICENSE 为 MIT，但原 README/镜像声明另有**署名、非营利、禁止卖课/卖插件/卖 token/倒卖及用途限制**。完整保留这些表述，不裁定法律差异，不改写为无条件商业授权。使用/再分发前请一并阅读；本移植免费、非营利，仅用于合法合规的个人使用与授权研究，遵守平台和模型供应商规则。

## 开发与验证

```sh
npm ci --ignore-scripts
npm test
npm run test:integration
```

`upstream-manifest.json` 固定 8 个保留上游文件的 SHA-256。构建从原文件生成 `runtime/original.js` 和 `SOURCE-MAP.json`，默认/自定义组装结果有独立原版哈希基准。

**34 项单测、24 项真实 OpenCode 2.0.32 隔离集成**。保留原 15+16 项，新增状态/脱敏错误、重入与并发、工具续接、linked 子会话、压缩后、测试宿主重启恢复、按需检测误判与人工说明次数限制。原版黄金哈希基准未改。

GitHub Actions 的 Linux/Windows/macOS Node 22 单测及 Linux 固定 `@opencode/cli@2.0.32` 集成已通过：[发布代码验收](https://github.com/tuoPzf/opencode-purge/actions/runs/39721773459)。三平台单测不等于三平台真实宿主验收。没有自动发布/部署工作流。

集成需要 PATH 中的 OpenCode，使用 Linux 独立 HOME/数据库和 loopback 模拟供应商，并拒绝非 fixture 的模型 HTTP 目标；不操作现用共享服务，不用真实模型账号。测试验证选择与隔离逻辑，**不是所有真实模型效果或长期内存的保证**。验收摘要随 Release 提供，不上传本机配置、凭据、聊天或数据库。
