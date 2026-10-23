# Changelog

版本号与发布资产从这一版起统一为 `0.x`：`1.1.71-opencode.5-diagnostics` 对应 `0.5.0`，`1.1.71-opencode.4-models` 对应 `0.4.0`。提示词基线仍是 dsh-purge 1.1.71，出处记在来源里。

## 0.5.1

- 插件 `id` 改为 `opencode-purge`，默认数据目录改为 `.opencode/opencode-purge`，命令重名回退改为 `/opencode-purge`。
- 旧 `<home>/dsh-purge/opencode-config.json` 只读回退保留；下一次写入落到新目录，不搬移、不删除。
- 回执前缀与权限元数据同步改名；新增一项旧目录回退单测（35 项单测、24 项集成）。

## 0.5.0

### Added

- `/purge status` 增加宿主与插件版本、配置有效性、当前模型匹配、最近组装记录、SHA-256、字节数及脱敏错误。配置损坏时仍可查询。
- `/purge refusal` 按需检查最近回复；原生 content-filter 与不确定文字线索分开表示。
- `/purge retry` 为符合条件的空响应提供一次人工复核说明。次数标记使用官方插件 storage；不发送模型请求。
- 诊断文档、适配审计和默认关闭配置示例。

### Fixed

- 同一 context event 重复或并发执行时叠加注入，包括保留段落引用的浅复制数组。
- 组装期间配置变化导致旧配置被提交。最多重建一次，持续变化则跳过当前注入。
- OpenCode 请求中残留 DSH 自动生成的工作目录占位段。
- provider/model 命名空间匹配碰撞。
- 模型目录不可用时，`off`、`models all/none/default` 仍可执行。
- Windows 检出自动换行导致上游逐字节哈希校验失败；通过 `.gitattributes` 固定 LF。

### Compatibility

- 保持原提示词生成物、开关、全模型/白名单命令及配置兼容；原生系统指令、工具与审批不变。
- 34 项单元测试；24 项 Linux / OpenCode 2.0.32 隔离集成，覆盖工具续接、linked 子会话、压缩、会话恢复及卸载。
- CI：Linux、Windows、macOS 单测；Linux 固定版 OpenCode 集成。
- 命令回执使用原生 pending inbox；各客户端即时显示仍有差异。拒答检测不触发自动重试。

## 0.4.0

- 支持全模型模式与精确 `providerID/modelID` 白名单。
- 新增 `/purge models list|all|only|add|remove|none|default`；模型范围与总开关独立。
- 缺少显式策略时保持保守 Flash 范围；损坏配置不回退为全开。
- 基于 dsh-purge 1.1.71 原提示词核心，使用 OpenCode V2 原生接口接入，不携带 DSH 宿主补丁。
- 15 项单元测试、16 项 OpenCode 2.0.32 隔离集成。
