# 更新记录

## 0.7.0-dev.1

- 合并 GitHub `main` 12-15 的提示词更新基线，同时保留 0.6.0-dev.1 的 profile、transport、安全读取与 0.5.1 固定基线；默认正文升级为针对 DeepSeek V4.1 Flash 1214 适配的 dsh-purge 1.8.13（`upstream/prompts/dsh-purge-1.8.13-opencode.md` → `runtime/default-prompt.js`，来源/哈希见 `prompt-manifest.json`）。
- 默认 `nativePromptMode: "replace"`：删除与注入冲突的 OpenCode 身份、行为守则与 AGENTS.md 分块，保留 tools/skills/mcp/env/date；`strip` / `preserve` 可选。
- OpenCode 专用 capability 段与 boost 强化段；支持 `injectPosition: head | tail | both` 与 `postPrompt` 本地槽位。
- 默认开启 `late`：在 `http.request` 的最终 JSON 请求体上再次注入/替换，支持 `inherit | prepend | replace`，失败原样放行。
- 修复模型默认匹配：加入 `opencode-go`、`deepseek-v4.1-flash-fast`、`DeepSeek V4.1 Flash 1214`。
- `promptVersion: "legacy-1.1.71"` 保留旧提示词、旧组装、旧默认行为，与 0.5.1 夹具逐字节一致；`runtime/original.js` 与旧 baseline 不变。
- 新增旧默认 prompt-inject.md 迁移识别（不修改用户文件）、bridge/append、latePosition、agents 过滤、agentsMd 指令人格清理、harness 语句中和、更完整的拒答检测语料与 capability mandatory 文案。
- 本地回归扩展至 59 项；不调用真实模型。

## 0.6.0-dev.1

- 在 0.5.1 上增量适配，保留固定原运行核心及 Flash 默认提示词组装。
- 新增可选 HTTP/WebSocket 传输指令存在性观测，默认关闭，不改请求或响应。
- 新增精确模型本地提示词 profile 与显式 plain 外壳格式。
- 管理命令改为服务端日志回执，避免 synthetic 回执进入后续模型上下文。
- 提示遗留 DSH-only 字段和 postPromptOrder 的实际边界。
- 修复字面标记误删、重复指令误报、异步关闭、卸载排队写入及空 profile 等复查问题，并加固有界读取、FIFO、descriptor 校验和 trace 清理。
- 模块回归 42/42；官方 OpenCode 2.1.4 隔离集成 15/15。详见 [测试](docs/TESTING.md) 与 [复查](docs/AUDIT.md)。
- 重写中英文 README、安装、配置、模型范围和诊断文档。此次为当前源码更新，没有创建或移动 tag/Release。

## 0.5.1 及以前

旧分支、提交、标签及原 0.5.1 发行附件保持可访问。其文档和测试属于当时版本，不代表本版行为；完整历史见项目站的提交与差异视图。

固定上游版本与署名见 [NOTICE](NOTICE) 和 [upstream-manifest.json](upstream-manifest.json)。
