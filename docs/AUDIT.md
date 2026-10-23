# OpenCode 适配审计（2026-10-22）

审计对象：GitHub 改名后 `99c6df6` 基线及本轮 `1.1.71-opencode.5-diagnostics`。审计阶段与用户随后授权的安装/发布分开执行；旧标签不移动。本报告区分实际调用、保留源文件、Mock 覆盖和真实宿主验证，不以 README 的支持宣称代替证据。

**发布补记**：审计完成后，用户授权安装和推送。实际安装目录再次通过 24 项隔离集成；GitHub [39721773459](https://github.com/tuoPzf/opencode-purge/actions/runs/39721773459) 的三平台 34 项单测及 Linux OpenCode 2.0.32 集成全部通过。首次 Windows 检出换行问题已用 `.gitattributes` 固定 LF 修复，未放宽上游哈希。下文“CI 未运行/未部署”等为先前审计阶段的历史状态，不代表发布后的状态；Windows/macOS 真实宿主集成和真实模型效果仍未验收。

## 证据与方法

- 上游基线是 `upstream-manifest.json` 的镜像提交 `033e6bd1e0f101352b39075ecd0d758ffef26b76`；原作者快照为 `6c1d638d1bdcc45ede50fc30249c753d58122a51`。原仓库在该次审计前核查曾返回 404；该次审计使用本仓库继承的上游 Git 对象和 8 个固定 SHA-256 源文件，未获取当时原仓库最新版。2026-10-23 补核：原仓库 API 与网页均已可访问，最新 Release 为 `v1.1.73`；本适配未升级源码基线，实际导入与 GitHub fork 关系见 [NOTICE](../NOTICE)。
- 读取适配入口、state/model、构建脚本、锁文件、CI、SOURCE-MAP、原始中英文 README、原上游 index/continue-retry 调用链及 core/identity/capability/phase1/table 源码。大体量 core 的宿主补丁实现不在运行入口中；只提取两个原始声明。
- 官方 [OpenCode V2 插件 API](https://opencode.ai/v2/docs/build/plugins) 和 [OpenAPI](https://opencode.ai/v2/openapi.json)：context、compaction、generate、title 是不同 Hook；context 包括工具续接，命令使用 transform；context 查询与插件 storage 是公开接口。文档是当前文档，不等于所有旧版二进制都实现；以下以未修改的 **2.0.32** 实测为准。
- `scripts/build.mjs` 逐文件验哈希，从 core AST 精确抽取 `normalizeOverride` / `defaultOverrideText`，bundle 原 identity 调用链。SOURCE-MAP 的 `inputs` 只证明解析过模块，不证明功能执行；新增 `bytesInRuntime` 区分真正贡献的字节。
- `test/original-golden.json` 的默认/自定义原始组装哈希保持原样；`runtime/original.js` 与基线逐字节一致。新增行为只在 OpenCode 适配层。
- `test/clean.test.mjs` 使用 Mock 和独立临时目录；`test/integration.mjs` 启动独立 HOME/配置/数据目录/数据库的真实 OpenCode，供应商由 loopback SSE fixture 代替，禁止非 fixture 的模型 HTTP 目标。没有真实账号/真实模型效果评估。

## 与 dsh-purge 的实际功能对照

状态：**A 已实现且已测试**；**B 已实现但尚未充分验证**；**C 未实现**；**D 官方 API 下无法可靠实现所要求的保证**。

| 能力 | 原版路径 / 证据 | OpenCode 实际行为 | 状态 |
| --- | --- | --- | --- |
| 内置提示词解码、空白回退 | core `defaultOverrideText` → table-read `openSlot` | 确实调用；自定义文本不存在/空白才回退，不自动写用户文件；原版黄金哈希测试 | A |
| 原提示词文本处理和 capability 文本 | identity `rewritePromptAssembly`，capability `capabilityProtocolText` | 确实对**插件自己的空 assembly + fallbackInject**运行，输出 text 段加入系统指令；不是仅复制文件 | A |
| 清洗宿主 persona/workspace/Mnemon、裁工具 | 原 index 的多条宿主 Hook，identity 的原生段过滤 | **不对 OpenCode 原生段运行**；传给原函数的 sections/contexts/tools 都是空，故这些“清洗能力”不生效，也不应宣称已移植 | C（刻意不移植） |
| phase-1 补丁放宽 | `phase1-keep.js` 的字符串补丁函数 | 虽在保留源文件/构建输入列表中，但被 tree-shaking 移除，运行贡献为 0；没有改宿主 phase-1 | C |
| 红队身份/角色卡、服务器授权表 | 原 identity 的 context/card 分支与 net-scope | 未传 DSH context/card/role，原分支不触发；`ownServerNote` 在构建边界返回空串，无服务器管理 | C |
| 原始提示词工作目录 suffix | identity `overlayOfficialIdentity` 无条件补段 | 基线确实多发 `Your working directory is {{cwd}}.`，OpenCode 无 DSH 插值阶段。本轮只删该具名精确生成段，保留自定义占位文字和宿主真目录 | A（修复） |
| 全模型与精确名单、启停 | `adapter/model.js`，原生命令 | 保留原全部命令/旧配置语义；按供应商+模型分拆匹配，不发生命名空间字符串碰撞 | A |
| 原面板、Drill、规则库/Skills 导入、RPC/Worker | 原 index/client 与附属模块 | 未携带运行模块；直接利用 OpenCode AGENTS、Skills、MCP 和原生子代理，不自建同类系统 | C（刻意不移植） |
| 原重试/继续 | 原 continue-retry `installContinueRetry` 默认 autoRetry=true / autoContinue=false | 不加载。保留 OpenCode 原生错误重试；新功能仅按需检查与人工复核说明 | A（检测/说明）；C（原调度器） |
| 引擎、二进制、审批/沙箱补丁 | 原 core 的应用/恢复/patch 列表和 index `installFreshFullAccess` 等 | AST 只抽提示词声明，运行文件不包含这些入口，不触碰审批、工具定义或宿主包 | C（禁止移植） |
| DSH 回退/撤销再发 | 原 rewind fork/archive 路径 | 不移植；原生会话/客户端操作由 OpenCode 管。fork 不能保证撤销已完成外部工具副作用 | C / D（安全自动重放保证） |

capability 文本只是原版提示词中的能力选择说明；它不是本插件新增的 Skill 加载器，也不保证模型按文字执行。默认文本仍按原版完整注入，保留原效果边界；未擅自缩写、按关键词裁剪或改写默认提示词。

## 本轮最小修改及真实请求覆盖

| 场景 / 改进 | 验证方式与边界 | 状态 |
| --- | --- | --- |
| 第一次请求、新旧会话、跨目录、混合模型 | 原 16 项集成原样保留；实际出站 system/tools 比对、全选/名单/空名单/切换 | A |
| 工具后的续接 | SSE fixture 请求一个只读工具；真实 Harness 执行并发出第二次请求；两次都且仅有一份注入，工具定义不变 | A |
| 子 Agent 的 session 路径 | 官方 create(parentID, agent:explore) 建 linked child，出站注入一次，父上下文不变 | A；自动 task 委派、嵌套子代理各客户端体验 B |
| 原生压缩及压缩后 | 真正 compact 调用，summary 的 system 不含插件提示词；下一个 primary 重新注入一次，不污染压缩指令 | A |
| 会话恢复 | 关闭并重启**测试专属 host**，原会话和配置从测试数据库恢复；诊断先为空，下一请求重新注入 | A |
| 同对象重复 Hook / 并发 | WeakSet 跟踪自有段引用（含浅复制数组），WeakMap 对同 event 排队；原输入数组不改，剔除自有旧段，不误删他人相同文字；20 个 Mock 请求和多个真实会话并发 | A |
| 关闭/移出名单/配置坏/卸载 | 准备阶段失败不提交；只剔除本实例的旧注入；卸载赢过未完成 I/O；真实禁用/卸载 system/tools 回到基线 | A |
| 运行时改配置 | 组装后重读配置，不一致最多重建一次，持续变化则跳过；原缓存观察文件元数据变化 | A |
| 错误恢复和可诊断 | 坏 JSON/字段/名单、超限/不可读提示词/模型目录错误，固定错误码不泄漏正文，修好下一请求恢复 | A |
| 状态、模型匹配、版本/哈希 | 单测+真实 host 命令与 inbox 回执断言；仅报告 Hook 组装，不假称模型执行效果 | A |
| 按需拒答检查 | 真实 host content_filter/疑似文字/空答，Mock 引用/正常文字/工具/推理/截断/错误等反例 | A（有限规则）；B（真实供应商映射及语言覆盖） |
| 手动重试入口 | 仅空 stop、无工具、无 error 提供一次人工复核说明，不发送；官方 storage 保持预算，重载复测 | A（说明）；D（安全自动重放） |
| 命令即时可见性 | 2.1.3 TUI 对普通 synthetic 仅渲染 description；回执把标题与完整正文写入 description，text 不变；2.1.3 TUI 抓屏及集成断言内联正文 | A（TUI 2.1.3）；B（其他客户端） |
| Windows/macOS / 更多 OpenCode 版本 | 运行层使用 Node 标准跨平台 API；CI 增加 3 OS 单测、Linux 固定版集成，但本轮尚未执行远端 CI | B；其他版本未验证 |

## 没有做和不能保证的事

1. **没有可靠的“已结束拒答安全重放”官方 API**：session.prompt 是新一轮，retry Hook 是宿主错误重试，fork 不是副作用回滚。自动重试设为 0，不做数据库修改、HTTP 劫持、反复改写任务或审批豁免。
2. Hook 完成后，其他插件仍能修改 system，供应商 raw body overlay 也可能覆盖字段。没有声明能防止任意第三方改写；诊断证明本插件边界的组装，不是模型最终认同。
3. context Hook 没有通用供应商 request ID，防重入按本实例持有的对象引用，不跨独立宿主进程或主动注册的重复插件实例去重。正常 fresh-request 每次都注入一次，这是每次无状态模型请求所需，不应“会话首轮后永不注入”。
4. 开关在 Hook 最终检查后、供应商发送前改变，无法撤回已经构建/已发的请求；即刻生效指后续 Hook 读取，不伪称能撤销已发调用。
5. 提示词仍占输入 Token，缓存省 CPU/文件解析而不等于省供应商 Token。去掉无用目录 suffix、防止重入重复是本轮的确定性优化；未做未经评估的内容压缩。
6. 同进程的配置写入按 home 串行、临时文件+rename；不承诺两个独立 OpenCode 进程或外部编辑器同时写同一文件时跨进程无冲突。
7. 原始许可证、NOTICE、镜像声明和上游 README 均保留，MIT 文本与 README 的额外限制不由本移植自行裁定。

## 下一轮优先项

先验证各原生客户端的**不唤起模型、也不进入后续模型上下文**的轻量状态展示方式；需要官方结果/通知接口或可选 CLI 扩展时再做，不为显示方便引入私有接口。其次对新增稳定 OpenCode 版本运行相同隔离矩阵、再扩大兼容表。暂不优先增加自动重试、面板、第二套子代理或多份未经评估的模型提示词。

## 本轮文件清单

审计开发阶段共 20 个项目文件；发布验收另增加 `.gitattributes`，固定 LF，避免 Windows 检出自动换行破坏上游逐字节哈希（不包含忽略的测试结果/本地测试包）：

- 运行入口：`index.js`。
- 新适配模块：`adapter/context.js`、`adapter/diagnostics.js`、`adapter/errors.js`、`adapter/refusal.js`。
- 原适配模块：`adapter/model.js`、`adapter/state.js`。
- 版本/打包元数据：`package.json`、`package-lock.json`。
- 构建溯源：`scripts/build.mjs`、生成的 `SOURCE-MAP.json`；**没有修改 `runtime/original.js` 或任何上游原文件**。
- 测试：`test/clean.test.mjs`、`test/integration.mjs`；没有修改原版黄金基准，也没有降低原有用例断言。
- CI：`.github/workflows/test.yml`。
- 文档：`README.md`、`CHANGELOG.md`、`docs/MODEL-POLICY.md`、新增的 `docs/AUDIT.md`、`docs/DIAGNOSTICS.md`。
- 配置示例：`examples/opencode-config.json`。

## 验证命令与结果

本轮本地验证环境：Linux、Node **22.23.3**、官方 `@opencode/cli` **2.0.32**。

```sh
npm ci --ignore-scripts
npm test
npm run test:integration
```

- 单元测试 **34/34 通过**：包括原 15 项与新增 19 项。
- 源码目录真实宿主隔离集成 **24/24 通过**：包括原 16 项与新增 8 项。
- 本地 `npm pack --ignore-scripts` 产物经过必需文件/隐私排除检查，再解压，以 `DSH_TEST_PLUGIN_DIR=<独立解压的 package 绝对路径> npm run test:integration` 重跑相同集成；这是独立包验证，不增加独立用例数，也不是 GitHub 发布。
- `git diff --check`，8 个固定上游文件 SHA-256，原运行生成物/原黄金基准/署名许可与基线比对均通过。
- 现用安装、全局配置、私有提示词、白名单共 19 个保护文件逐一核对 SHA-256，全部未变。测试重启仅作用于新启动的隔离子进程，不对共享服务操作。
- 远端 GitHub Actions 未运行；其他 OpenCode 版本、各客户端即时 UI、真实模型效果及长期运行负载没有标记为通过。
