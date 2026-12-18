# 模型范围与请求行为

## 匹配规则

明确配置的名单一律按 `providerID` 和 `modelID` 精确匹配。相同模型名位于不同 provider 下是不同项。`models all` 没有模型家族限制；`models none` 是空名单，而不是全局关闭开关。

省略 `modelPolicy` 或运行 `models default` 时保持兼容范围：

- `opencode/deepseek-v4.1-flash`、`opencode/deepseek-v4.1-flash-free`。
- `opencode-go/deepseek-v4.1-flash`、`opencode-go/deepseek-v4.1-flash-free`、`opencode-go/deepseek-v4.1-flash-fast`。
- `deepseek/deepseek-flash`，且目录显示名匹配 `DeepSeek V4.1 Flash`（允许旧兼容分隔符及可选 `1017` / `1214` 后缀）。

旧 DeepSeek 别名模式需要查询当前模型目录确认显示名。显式白名单不再额外加这一名称限制。

## 是否有 DS 1017/1214 特殊注入逻辑？

**没有单独按版本分支的提示词组装路径。** 默认模式同时识别 1017 与 1214 别名；选中之后调用同一组装函数。没有专用 `promptProfiles` 时，所有选中模型使用同一份内置 1.8.13 适配正文、OpenCode capability 与 boost。不同供应商的原生协议序列化由 OpenCode 完成。

## 请求生命周期

1. 读取配置并检查主开关、实例状态、模型范围与 `agents` 白名单；若新模式下 `prompt-inject.md` 命中旧 1.1.71 默认标记，内存中改用 1.8.13 默认并标记 `promptMigration`，不写回用户文件。
2. 从原版核心组装插件自己的提示词，不传入原生指令、工具或上下文让上游处理。
3. 在异步准备后复核配置，变化最多重建一次，持续变化则跳过。
4. 按 `injectPosition` 把插件段放在原生 system 前/后；按 `nativePromptMode` 对原生 system 分类替换/清理（`replace` 默认丢弃身份、守则与 AGENTS.md，保留 tools/skills/mcp/env/date；其他插件的纯 `text` system 分块同样会被丢弃，需保留时用 `preserve` 或把 `text` 加入 `nativeKeep`）。原生消息、工具、生成参数和权限不做修改。
5. 下一次 primary / 工具续接重新组装；标题、压缩和 transient generate 不注册注入。
6. 若配置开启 `late`，在 `http.request` 最终 JSON 体上再次保证注入存在（失败放行）；这是各类 context hook 之后的最后一道保险。

同 event 并发按对象串行；按事件保存原始 system 引用，关闭/卸载或未选中时恢复原数组；不凭相同文字或哈希误删他人的指令。`nativePromptMode:"replace"` 是按分类整体替换 system 的显式行为（不是去重），其他插件的 `text` 分块按配置被丢弃。不同实例、独立宿主进程或其他插件不受本实例去重控制。

## 关闭和卸载的边界

关闭后未来请求不加插件段也不重写系统；卸载后注销注册项、清理缓存及 trace，取消未提交的排队变更，并等待已开始写入收尾。原配置和提示词文件保留。

已完成/已提交的写入不回滚；已经组装/发送的请求、旧聊天回执、费用与外部工具副作用无法撤销。也不防止其他插件或供应商 raw-body overlay 在本插件之后改写请求（`late` 开启时会在此后兜底，除非其他插件在本插件之后再次改写）。
