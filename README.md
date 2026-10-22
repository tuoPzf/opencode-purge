# dsh-purge-opencode

> **本地开发分支 `model-whitelist`（尚未发布/安装）**：已扩展为可选择任意会话模型，增加全部模型模式和精确白名单，使用方法见 **[全模型与白名单](docs/MODEL-POLICY.md)**。GitHub 已发布的 `.3-clean` 仍是 Flash 专用版，下面的 Release 安装说明对应已发布版，不要把两者混淆。本轮未更改现用插件、全局配置或开关。

**从他人项目 fork 而来的非官方 OpenCode V2 精简移植。支持 OpenCode 提供的免费 DeepSeek V4.1 Flash，以及 DeepSeek 官方渠道的 V4.1 Flash 1017。**

> 原项目、提示词和核心处理代码来自 **[YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)**，原作者 **YuJunZhiXue（叫我小杨同学 / 小杨）**。原仓库目前不可访问，本仓库 fork 自 **[ZhekaiZheng/dsh-purge 镜像](https://github.com/ZhekaiZheng/dsh-purge)**。**不是我们原创的 dsh-purge，也不是 DeepSeek 或 OpenCode 官方插件。**

Unofficial, source-derived OpenCode port of dsh-purge. Supports **OpenCode's free DeepSeek V4.1 Flash** and **DeepSeek V4.1 Flash 1017**, without a separate chat or panel. Native permissions remain enforced.

## 它做什么

插件开启后，**任何已加载插件的工作目录、任何新旧会话**，只要选择下表中的模型，下一次主模型请求就会自动加入原 dsh-purge 提示词。

- 不需要创建专用会话，不需要面板，也不需要每次手动粘贴提示词。
- 在同一个会话切换 OpenCode Flash / DeepSeek 1017 即可；切换到其他模型则直接透传。
- 保留宿主 system、AGENTS.md、原生工具、Skills、MCP 与审批规则，不改 OpenCode 本体。
- 没有额外模型工具、Worker、常驻子进程、端口、轮询、自动重试或自动续跑。
- 只处理会话的主模型请求（含工具续接）；标题生成、压缩摘要和 transient generate 不注入。

**这是提示词适配，不是服务端解锁：不保证模型永不拒绝，不提供免费额度、账号或 API Key，也不绕过原生审批、计费、配额或供应商限制。**

## 支持的模型

| 使用入口 | providerID | 模型 ID | 说明 |
| --- | --- | --- | --- |
| **OpenCode 免费模型** | `opencode` | `deepseek-v4.1-flash-free` | 在 OpenCode 中选择 DeepSeek V4.1 Flash Free |
| OpenCode 普通入口 | `opencode` | `deepseek-v4.1-flash` | 同样支持；是否收费取决于供应商政策 |
| **DeepSeek 1017** | `deepseek` | `deepseek-flash` | 每次核对显示名称为 `DeepSeek V4.1 Flash 1017` 或 `DeepSeek V4.1 Flash` |

其他供应商的同名模型、V4/V4.2/V5、Pro 或其他 Flash 不会误命中。如果 `deepseek-flash` 将来指向新版本，名称校验不通过时不会注入。

> 上表是已验收的模型标识，不是对这些模型永久可用或永久免费作保证。模型选择与账号连接仍按 OpenCode / DeepSeek 自身的说明进行。

## 环境要求

- **OpenCode V2**，已在未修改的 **2.0.32** 上验收。不是 V1 插件，未保证其他版本兼容。
- OpenCode 能正常调用上表中的至少一个模型。
- 可写的插件私有数据目录。运行包零第三方依赖；从源码开发需要 **Node.js ≥22.13** 和 npm。

## 安装：推荐使用 Release 包

1. 在 [Releases](https://github.com/tuoPzf/dsh-purge-opencode/releases) 下载 `.tgz` 运行包，并用同页 `SHA256SUMS.txt` 校验。
2. 解压到固定目录，例如 Linux/macOS：

   ```sh
   mkdir -p "$HOME/.local/share/dsh-purge-opencode"
   tar -xzf dsh-purge-opencode-1.1.71-opencode.3-clean.tgz \
     -C "$HOME/.local/share/dsh-purge-opencode" --strip-components=1
   ```

   使用系统解压工具也可以；最终插件目录中应直接有 `package.json`、`index.js`、`adapter/`、`runtime/`。**不要只复制 index.js，也不要删除包内许可证。**

3. 编辑全局 `~/.config/opencode/opencode.jsonc`（Windows 通常是 `%USERPROFILE%\.config\opencode\opencode.jsonc`；设置了 XDG_CONFIG_HOME 时以 OpenCode 实际配置目录为准）。将下面条目**加入原有 `plugins` 数组**，不要覆盖其他配置：

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [
       {
         // 换成你自己的绝对路径，不要原样照抄 <your-user>。
         "package": "/home/<your-user>/.local/share/dsh-purge-opencode",
         "options": {
           "home": "/home/<your-user>/.local/state/dsh-purge-opencode"
         }
       }
     ]
   }
   ```

   Windows 路径可写成 `C:/Users/<your-user>/...`。`package` 是程序目录，`home` 是私有数据目录，**两者分开**，升级时不要覆盖数据目录。

4. 配置被 OpenCode 自动加载后，在任意会话输入：

   ```text
   /purge on
   /purge status
   ```

5. 选择 **OpenCode 的 DeepSeek V4.1 Flash Free**，或 **DeepSeek 的 V4.1 Flash 1017**，正常发送消息即可。**旧会话也可以，不必额外新建。**

首次安装缺少状态文件时默认关闭，必须先执行 `/purge on`。不需要 API 密码、serverURL、MCP 服务或额外监听端口。若未看到 `/purge`，先检查 OpenCode 插件列表中的加载错误；不要为了排查直接删配置或重启共享服务。

### 从 Git 克隆安装

```sh
git clone https://github.com/tuoPzf/dsh-purge-opencode.git
```

将克隆目录的**绝对路径**填入上面的 `package`。仓库已提交构建后的 `runtime/original.js`，正常使用无需 npm install/build。开发与验证命令见下文。

也可按 [OpenCode V2 Git 插件安装文档](https://opencode.ai/v2/docs/plugins) 使用 `opencode plugin add 'github:tuoPzf/dsh-purge-opencode#v1.1.71-opencode.3-clean'`。其默认数据目录是各工作目录内的 `.opencode/dsh-purge`；若希望跨项目共享开关，仍建议使用上面的 object 配置，显式指定同一个绝对 `home`。

### 仅对一个项目启用

把同样的条目放入该项目的 `opencode.json(c)`，而不是全局配置。全局配置适用于各项目，但仍尊重项目/系统的显式插件禁用策略。

## 开关、共享与自定义

| 命令 | 行为 |
| --- | --- |
| `/purge on` | 开启，下次主请求生效；兼容 `/purge apply` |
| `/purge off` | 停止后续注入、清掉提示词缓存；兼容 `/purge revert` |
| `/purge status` | 查看开关状态 |

命令执行本身不调用模型，照常受原生审批限制。`purge` 若已被别的命令占用，改用 `/dsh-purge on|off|status`。多个目录指定同一个 `home` 时开关共享；不必逐个会话开启。

数据文件：

```text
<home>/
├── prompt-inject.md                   # 可选：自己的提示词
└── dsh-purge/
    └── opencode-config.json            # enabled 布尔开关及兼容选项
```

- `prompt-inject.md` 不存在或为空时，使用原项目内置的提示词；不会自动创建或覆盖用户文件。
- 自定义提示词保存后，下次请求自动重读，不需要面板。上限 512 KiB。
- 状态文件缺失时默认关闭；损坏或读不到时不注入，保留宿主原请求，不自行修复或扩大权限。
- 兼容 `capabilityProtocol`、`postPrompt`、`postPromptOrder`；其他退休功能的字段不再产生动作。

## 关闭、升级和卸载

**临时关闭**：`/purge off`。后续请求恢复为不追加插件提示词的状态，保留轻量控制命令/hook，方便重新开启。

**升级**：替换程序目录，保留 `home` 数据目录与原有配置；建议使用新的版本目录并只更新 `package` 路径，避免覆盖正在加载的文件。按 OpenCode 的配置加载机制生效，不自动重启宿主。

**完全卸载**：从 OpenCode 配置删除本插件条目；插件卸载时注销 hook 和命令。不自动删私有数据，确认不需要后再自行清理。

**回滚边界**：开关只影响下一次请求；已经发出的请求、回答、费用及模型执行过的文件操作不会消失。不会自动清聊天、回退历史或覆盖工作区。ESM 模块由宿主管理，不能承诺关闭后立刻回收每一个已分配字节。

## 与原版的区别

本项目只保留上述 Flash 使用路径，不是完整的 DSH 功能复刻：

- 保留原内置提示词、解码函数、`rewritePromptAssembly` 及相关文字处理，**不是另写一个类似提示词冒充原版**。
- 移除 React 面板、RPC、Drill 工具及其 Skills、服务器/扫描管理、子代理调度、历史回退、自动重试/续跑、Worker 和 API 鉴权。
- 原网络目标卡 `ownServerNote` 在适配边界返回空串，不再读取服务器登记或发现 DSH_HOME。此差异见 `SOURCE-MAP.json`。
- 不把 OpenCode 原生段落交给 DSH 清洗器，不打 ASAR/二进制补丁，不修改权限策略。
- 提示词仍会增加模型输入 Token；没有常驻轮询不代表所有本地开销或调用费用为零。

## 原作者、来源与许可

| 层级 | 来源 |
| --- | --- |
| **原作者** | [YuJunZhiXue](https://github.com/YuJunZhiXue)，提交署名“叫我小杨同学”，LICENSE 署名“小杨” |
| **原仓库** | [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)；本次核查返回 404，仍保留原链接 |
| 镜像存档者 | [mmparko/dsh-purge](https://github.com/mmparko/dsh-purge)，依据镜像中保留的 `MIRROR-NOTICE.md` |
| **本次实际 fork 来源** | [ZhekaiZheng/dsh-purge](https://github.com/ZhekaiZheng/dsh-purge)，GitHub fork 关系保留 |
| OpenCode 移植维护 | [tuoPzf/dsh-purge-opencode](https://github.com/tuoPzf/dsh-purge-opencode)，仅维护独立适配与精简，不主张原代码/提示词原创 |

- 原版版本：**1.1.71**；原上游快照 `6c1d638d1bdcc45ede50fc30249c753d58122a51`。
- 使用的镜像提交：[`033e6bd1e0f101352b39075ecd0d758ffef26b76`](https://github.com/ZhekaiZheng/dsh-purge/commit/033e6bd1e0f101352b39075ecd0d758ffef26b76)。其相对快照只新增镜像说明；原 Git 历史保留。
- 本仓库的 `main` 是 OpenCode 移植，继承的 `master`/旧 tag 是上游历史，**不要把上游旧 tag 当 OpenCode 安装包**。
- 原始 [LICENSE](LICENSE)、[镜像说明](MIRROR-NOTICE.md)、[原中文 README](docs/upstream/README.zh-CN.md)、[原英文 README](docs/upstream/README.md) 原样保留。镜像说明描述的是其备份时的历史状态，不表示本精简版包含那些原功能。
- 原 LICENSE 标为 MIT，但原 README/镜像说明另有**署名、非营利、禁止卖课/卖插件/卖 token/倒卖及用途限制**。此处完整保留两种表述，不自行裁定其法律效力，也不把它们改写成无条件商业授权。使用或再分发前请一并阅读；本移植免费、非营利。
- 请保留原作者与完整来源链，不隐瞒来源或冒充原创。仅用于合法、合规、获得授权的研究和个人使用，遵守平台及模型供应商规则。

## 开发与验证

源码与 8 个保留上游文件在 `upstream/`；构建逐文件校验 `upstream-manifest.json` 的 SHA-256，再生成运行模块及 `SOURCE-MAP.json`。默认/自定义组装结果有精简前原模块的独立哈希基准。

```sh
npm ci --ignore-scripts
npm test
npm run test:integration
```

集成测试需要 PATH 中有 **OpenCode 2.0.32**，在 Linux 使用独立 HOME、数据库、全局配置和 loopback 模拟供应商；专用 transport 会拒绝非 fixture 的模型 HTTP 目标，不操作现用共享服务或真实模型账号。`/proc` 采样是 Linux 专用的短测，不是长期独占内存保证。

已验收：**9 项单测、12 项真实宿主隔离集成**，独立 Release 包再次通过同样 12 项集成，覆盖免费/普通 Flash/1017、同会话模型切换、双目录共享开关、原生拒绝、关闭/卸载后的请求与工具定义对比。验收摘要随 Release 提供，不上传本机配置、凭据、聊天或测试数据库。
