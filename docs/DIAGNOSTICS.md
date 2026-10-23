# 状态诊断与按需拒答检查

适用于 `1.1.71-opencode.5-diagnostics`。所有命令沿用 OpenCode V2 的官方 command transform，不注册模型工具、不自动发消息给模型。

## `/purge status`

报告包含：

| 字段 | 含义 |
| --- | --- |
| `loaded`、`pluginVersion`、`hostVersion` | 当前插件实例已完成加载、包版本、宿主版本；插件加载失败时命令本身不存在 |
| `configValid`、`enabled`、`policy` | 当前文件校验结果、开关和模型范围；坏配置不覆盖，开关显示 unknown |
| `currentModel`、`modelMatches` | 宿主当前会话显式模型及匹配结果；未解析的默认模型显示 null/unknown，不猜测 |
| `prompt` | 当前可组装内容的 SHA-256、UTF-8 字节数、段数和 bundled/custom 来源，不含正文 |
| `lastAttempt` | 本会话最近一次 context Hook 的结果、模型和时间 |
| `lastInjection` | 本会话最近成功组装的注入及哈希；关闭后保留为历史观测，不代表仍在生效 |
| `lastError` | 当前实例最近错误的固定代码、固定原因、阶段、时间及是否恢复 |

`injected` **只表示 context Hook 成功组装**，不是供应商已接收、模型已遵从或已经解除某种限制。`prompt.sha256` 是当前配置的预览，`lastInjection.injection.sha256` 是当时实际组装的内容，编辑提示词后两者可以不同。哈希以 `JSON.stringify` 序列化的插件 text 段数组计算；字节数不是精确 Token 数。

观测仅在内存中保存最多 100 个会话；卸载/重载/宿主重启后清空，不读取旧聊天来伪造“最近注入成功”。错误不会输出原始 exception、JSON 片段、堆栈、路径、系统提示词或供应商响应正文。必要日志形如 `[opencode-purge] context: CONFIG_PARSE`，同阶段同错误连续发生时抑制重复日志。

### 命令回执的官方 API 边界

服务端命令 executor 返回 `Promise<void>`，没有通用的客户端即时结果/输入框替换接口。本项目沿用 `ctx.session.synthetic({ resume:false })` 返回诊断，**不为了展示而唤起模型**。在 2.0.32 中，这先进入原生 pending inbox，而不是立即写入活动 transcript。

OpenCode 2.1.x 的 TUI 把普通 synthetic（没有 subagent/shell 元数据）当作 notice，**只渲染 `description`，不渲染 `text`**。因此只发送标题时，即使 transcript 与 inbox 中的正文完整，界面也只显示标题。插件不通过模型调用、改客户端或改数据库绕过这一行为，而是把标题与完整正文一起写入 `description`：

```text
OpenCode Purge /purge status
OpenCode Purge 状态（仅本次加载内的观测；不含提示词正文）：
{...}
```

`text` 保持原有正文，inbox、transcript 和后续上下文消费者不受影响；`/purge status` 与 `/purge models list` 的正文因此能在 2.1.3 TUI 内联显示。也可以使用同一宿主的官方 CLI 读取 inbox：

```sh
opencode api get /api/session/<sessionID>/inbox
```

找到最新 synthetic 的 `payload.text`；执行后续普通请求时，原生 Harness 会按自己的规则消化这些回执。命令回执可能进入后续上下文、消耗少量 Token；没有声称它们完全不进历史。不要为看报告而删除会话、改数据库或重启共享服务。状态功能已做真实宿主 API 验证，`description` 内联正文在 OpenCode 2.1.3 TUI 抓屏与集成中断言；**其他 Web/桌面端的即时显示尚未充分验证**。

## `/purge refusal`

这是用户主动调用的只读检查，默认没有后台检测、轮询或事件订阅。只通过 `ctx.session.context` 读取**当前会话活动上下文**中最近的 assistant；不读全库、其他会话、推理正文或工具输出，也不保存被检查的文本。

| 结果 | 含义与处理 |
| --- | --- |
| `provider_refusal` / `native_content_filter` | 宿主已归一化出 `finish:content-filter`；仅报告，拒绝提供重试入口 |
| `unknown` / `unverified_text_signal` | 开头出现少量中英文拒答样式；只是线索，不确认为拒答、不自动重试 |
| `unknown` / 其他原因 | 空输出、未完成、出错、截断、工具活动、没有助手回复、已有新输入或压缩；不猜测原因 |
| `not_observed` | 未观察到本检测器识别的线索，不保证内容不是拒答 |

不扫描原始 HTTP/SSE/WebSocket，不把 HTTP 403/网络错误直接当成安全拒答，不依赖供应商错误正文。文本识别是保守的有限规则，无法识别所有语言、变体或委婉拒答；引用/正常描述不被确认为拒答。

## `/purge retry`：人工复核说明，不是重放按钮

仅在**最近一轮没有任何工具调用、最近回复正常 stop 且正文为空、没有原生 error、没有更新的用户输入/压缩**时，提供“检查授权、检查网络、在原输入框审阅后手动发送”的说明草稿。

- 自动模型请求/自动重试次数恒为 **0**，不存在重试循环、消息重放或工具重放。
- 每条空回复最多给出 **1 次**说明；通过官方插件 storage 保存消息/会话 ID 的哈希标记，无正文；同实例并发串行，重载和重启后仍保持限额。存储失败时不放行。
- 明确 content-filter、疑似拒答、任意工具活动等情况不提供草稿，避免把“重试”用作重复规避安全限制或重复执行工具。
- 查看受原生 `read` 权限约束；此命令因写入说明次数标记，受原生 `edit` 权限约束，不改变工具审批。
- 不自动填充客户端输入框、不撤回原历史、不改变任务文字。用户自己发送的新请求、手动反复操作或另一个独立宿主不受本插件的次数标记约束；不宣称可限制用户在插件之外的操作。

为什么不自动重试：官方 `retry` Hook 管的是**宿主已决定的错误重试**；它不是一个可以安全重放已结束 assistant turn、跨所有工具实现幂等性的 API。`session.prompt` 会开启新的用户轮次；`session.fork` 也不撤销现实工具副作用。因此保留原生网络重试，不实现自动拒答重试，不劫持内核、数据库或权限。

## 常见排查

| 症状 | 检查 / 恢复 |
| --- | --- |
| 没有 `/purge` | 尝试 `/dsh-purge`（重名回退）；检查 OpenCode 原生插件列表和加载日志，确认 package 是完整目录、是 V2 |
| `enabled:false` | 明确选择模型后 `/purge on`；列出/更改名单不会开启开关 |
| `modelMatches:false` | 复制模型目录里的精确 provider/model；当前别名显示名称变化时，兼容默认范围可能不再命中 |
| `lastInjection:null` | 当前实例未观察到成功请求，或刚重载；正常发送一次授权任务，再查状态，不以模型自述为依据 |
| `CONFIG_PARSE` / `CONFIG_SHAPE` / `POLICY_INVALID` | 备份并修正私有 JSON；`enabled`/`capabilityProtocol` 用布尔值，`postPrompt` 用字符串，`postPromptOrder` 用有限数字；保留无关字段 |
| `CONFIG_TOO_LARGE` | 配置限 64 KiB；不要把完整聊天/提示词塞进配置 |
| `PROMPT_TOO_LARGE` / `PROMPT_READ` | 提示词限 512 KiB，确认是可读文件；修复后下一请求自动恢复，不自动删除用户内容 |
| `MODEL_CATALOG` | 检查宿主模型目录；显式 all/whitelist 的请求匹配不需要扫描目录；off/all/none/default 仍可使用 |
| `CONTEXT_READ` / `STORAGE_WRITE` | 无法可靠检查/保存预算时返回 unknown 或不提供说明，不试图从数据库补读 |
| 关闭后旧回答仍然存在 | 关闭只影响未来请求，已发请求、Token 费用、已完成工具副作用和历史不会撤销 |

恢复旧发行版时，移回旧程序目录的插件路径即可，保留同一个私有 `home`；新版本没有迁移或删除旧配置。新增人工复核标记位于宿主官方插件 storage，由宿主管理，不直接打开其数据库。
