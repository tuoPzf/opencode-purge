# 测试与可复现性

## 已完成的验收

版本 `0.7.0-dev.1`，Linux / Node 22：

| 范围 | 结果 | 边界 |
| --- | --- | --- |
| 模块回归 | 59/59，0 跳过 | 本地 fixture / mock，无网络。 |
| review / restore 筛选 | 由 `scripts/test-local.mjs` 选择 | 是上述回归的子集。 |
| 隔离真实宿主 | 需在当前环境重跑 | 旧版 15/15 记录属于 0.6 基线；本地保留的宿主驱动 `test/host-integration.mjs` 不在公开源码树，且仍固定 `promptVersion: "legacy-1.1.71"` 测旧矩阵，不冒充 0.7 默认 replace/boost/late 的结果。 |

宿主矩阵验证实际 Chat Completions 和 OpenAI Responses 驱动、原段每次一次、工具续接、linked 子会话、压缩与 generate 排除、关闭恢复、热卸载、关闭状态在隔离重启后持久化。没有把模拟供应商的回答当成真实模型效果。

真实宿主 WebSocket、Windows/macOS、长期负载与真实模型效果没有标记为该矩阵验收通过。

## 本地回归

在完整源码目录中，确认允许仅项目内创建测试文件后运行：

```sh
PURGE_TEST_AUTHORIZED=1 node scripts/test-local.mjs all
PURGE_TEST_AUTHORIZED=1 node scripts/test-local.mjs audit
PURGE_TEST_AUTHORIZED=1 node scripts/test-local.mjs restore
PURGE_TEST_AUTHORIZED=1 node scripts/check-baseline.mjs
```

不安装依赖。测试 HOME/XDG/cache/temp 都在当前源码内，子进程由 Node 权限模式限制只写本项目，网络和监听入口被禁用，不提供子进程创建权限。Linux FIFO 和 symlink 夹具由父 runner 精确预置，不为通过测试放开全盘写权限。

`baseline/installed-0.5.1` 是只含公开程序文件的逐字节旧版夹具；`baseline/installed-manifest.json` 仅保留来源版本、文件名和固定哈希，不含维护者机器路径、私有配置或生产状态。不能为通过回归而更新这些预期。

## 隔离宿主复现

维护者的真实宿主驱动需要现有 OpenCode 2.1.4 可执行文件、Linux user/network namespace 与 Landlock ABI 支持。它将所有写入限制在项目内，并在独立网络 namespace 只启用 loopback。缺少隔离能力时不得退成真实供应商测试。

该驱动的机器专用启动路径和运维记录不作为通用安装器发布。这里报告的是已完成矩阵；源码下载者可复现模块回归，不把缺少独立宿主驱动伪装成完整端到端复现。

## 不变性

- `runtime/original.js` 与固定 0.5.1 夹具一致；`promptVersion: "legacy-1.1.71"` 下默认/自定义/空文件回退、capability 与 postPrompt 的段落、顺序、哈希和字节数一致。
- 新版 `runtime/default-prompt.js` 由 `scripts/build-default-prompt.mjs` 从 `upstream/prompts/dsh-purge-1.8.13-opencode.md` 确定性生成；`test/purge-v2.test.mjs` 校验哈希与结构。
- Off/unload 不改 future native system/messages/tools/options；同一 context event 关闭后恢复原 system 数组引用。`nativePromptMode: "replace"` 会改写 system 分块，属于显式配置行为，不是关闭状态。
- HTTP/WS 观测仍只读、不改 body/frame；`late` 的请求重写可关闭、按 `lateKinds`/`lateAgents` 过滤、失败原样放行。
- 不强行把正常增长的业务对话或供应商 replay ID 还原成首轮；不能撤销已发请求或工具副作用。
