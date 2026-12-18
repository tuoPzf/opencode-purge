# 诊断与人工复核

## 查看结果

`/purge status`、`/purge trace status`、`/purge refusal` 等结果写入 **OpenCode 服务端日志**，前缀 `[opencode-purge] command ...`。WebUI 聊天不增加 synthetic 回执，命令也不发送模型请求。

`status` 报告本实例版本、配置有效性、当前模型匹配、提示词来源/格式/哈希/字节数（含 `promptVersion`/`promptSource`/`promptSha256`/`promptMigration`、`tailSections`）、`nativePromptMode`/`injectPosition`/`boost`/`agents`/`late`/`lateMode`/`latePosition`、上次组装和脱敏错误；`bridge`/`append`/`agentsMd` 属配置项，状态不输出正文。历史观测不等于当前请求成功，不跨实例或重载持久化。

## 可选传输观测

默认关闭。用 `/purge trace on` 开启，`off` 清理；这不会自动开启主开关或改变名单。

- HTTP 检查原生 Request 的 clone，不替换请求、正文、header 或 Response。
- WebSocket 检查原生发送 frame 的字符串，不改 frame，不采集响应正文。
- 只在 Responses `instructions` / developer input、Chat Completions system/developer message，以及兼容 system 字段中匹配。
- 用户、assistant、工具正文不能证明系统注入。相同段需要各自的非重叠出现，空预期不是 complete。
- 只保留指令字段哈希/字节数、段落命中数/顺序、有限协议名和 HTTP 状态，不记录正文、端点、密钥、账户或原始异常。
- 每次最多 1 MiB，HTTP clone 最多等 200 ms；每实例最多 100 个会话，每条记录最多 8 次观测；5 分钟后在访问时过期，没有后台定时器。

`complete` 只证明该观察点存在预期段落，不是模型遵从、越过限制或最终上游报文的证明。缺失 Hook、布局未知、超限、超时或配置变化都保持 unknown/无证据，不阻止原生请求或触发重试。HTTP 403 本身不认定为内容过滤。

关闭、卸载、替换或淘汰记录时释放预期正文引用；等待模型目录期间关闭也不会再开始检查正文。

## 按需响应检查

`refusal` 只看最近一条助手消息的有限文字/原生 finish 信号，疑似文字标为不确定，不扫描推理、工具输出或请求正文。

`retry` 名称为兼容入口：它**不会重试**。仅对已完成、无工具、无错误的空 stop 响应提供至多一次人工检查说明，通过原生插件 storage 记预算；明确服务端过滤、部分输出或工具活动不走此入口。请自行审阅任务后在输入框手动发送，不能把外部工具当成可安全自动重放。

## 常见错误码

| 错误码 | 检查方向 |
| --- | --- |
| CONFIG_PARSE / CONFIG_SHAPE | JSON 语法与字段类型。 |
| CONFIG_READ / CONFIG_TOO_LARGE | 文件权限、普通文件与 64 KiB 上限。 |
| POLICY_INVALID / MODEL_CATALOG | 名单格式与模型目录可用性。 |
| PROMPT_READ / PROMPT_TOO_LARGE | 提示词可读性、普通文件与 512 KiB 上限。 |
| PROFILE_INVALID / PROFILE_PATH | 精确模型键、相对路径与目录边界。 |
| PROFILE_READ / PROFILE_EMPTY | 指定文件是否存在，去壳后是否仍有正文。 |
| TRANSPORT_HOOK_UNAVAILABLE | 宿主没有该观察 Hook；原注入不因此关闭。 |
| LATE_REWRITE | `http.request` 兜底重写失败；原生请求保持原样。 |
| PROMPT_BUILD / PROMPT_EMPTY | 提示词组装失败或内置正文为空。 |
| PLUGIN_STOPPED | 实例已停止，未提交排队变更不再执行。 |

错误日志使用固定原因，不拼接可能含秘密的原异常文本。修好配置后在下一次请求复核，不靠重写历史或重启整个服务排查。
