# 全模型与白名单

适用于 `1.1.71-opencode.4-models` 及向后兼容的 `.5-diagnostics`。程序支持全部模型和精确白名单，但不会在安装/升级时自动开启全部模型。

## 支持范围

不再把功能硬锁在 Flash 上。凡是 **OpenCode 能正常用于会话主请求**的供应商/模型，都可以选择加入白名单，或显式选择全部模型模式。包括原有的 OpenCode 免费 Flash、普通 Flash、DeepSeek 1017，以及其他供应商与自建接口模型。

这是**原提示词处理链的应用范围扩展**，不是把 DSH 宿主补丁搬到所有产品。仍不改变宿主 system、工具、审批、模型设置、历史或网络路由。不会让不可用的模型变得可用，不提供账号/额度，不保证任何模型一定不拒绝，也不保证不同供应商/协议的实际效果相同。

当前仍共用原内置提示词或 `<home>/prompt-inject.md`，没有增加多份按模型提示词、面板、Worker、RPC 或后台轮询。标题、压缩和 transient generate 仍不注入。

## 两层控制

1. **总开关**：`/purge on` 或 `/purge off`。
2. **模型范围**：下面的全部模式或白名单。

**修改模型范围不会自动开启总开关。** 总开关关闭或白名单为空时，没有模型注入。

## 命令

```text
/purge models                         查看当前范围和模型目录
/purge models list                    同上
/purge models list flash              过滤模型 ID / 名称，方便查找
/purge models all                     对全部会话主模型应用，含未来新增模型
/purge models only provider/model ...  改为白名单，只选这些模型
/purge models add provider/model ...   向白名单增加模型
/purge models remove provider/model ... 从白名单移除模型
/purge models none                    清空白名单，但不改总开关
/purge models default                 删除显式范围设置，恢复旧版 Flash 兼容范围
/purge status                         查看总开关及模型范围；.5 还含模型匹配、哈希和错误
```

默认命令名被占用时仍改用 `/dsh-purge`。命令本身不发模型请求；查看受原生 read 权限约束，改动受 edit 权限约束。命令会留下不自动续跑的状态回执；2.0.32 中先进入 pending inbox，客户端显示限制见 [诊断说明](DIAGNOSTICS.md)。

### 例：免费 Flash、DeepSeek 1017 与 DeepSeek Pro

```text
/purge models only opencode/deepseek-v4.1-flash-free deepseek/deepseek-flash deepseek/deepseek-v4-pro
/purge on
```

### 例：增加其他模型

1. `/purge models list` 找到实际模型。
2. 复制目录中的 `providerID/modelID`，执行 `/purge models add <复制的标识>`。
3. 在同一个新旧会话选择这个模型，下一次主请求就应用。未选模型保持原样。

目录中 `[x]` 代表已选中，`[ ]` 代表未选中；**`[x]` 不代表总开关已经开启**。模型 ID 可能含 `/`，按目录完整复制；标识区分大小写，显示名称不能替代 ID。

`only` 和 `add` 会验证模型确实在当前目录中，遇到未知 ID 整个操作失败，不部分保存。`remove` 可以移除已离线的旧 ID。重复条目自动去重。不支持 `provider/*` 或正则；全部范围必须明确使用 `models all`。

全部模式下不接受 `add/remove`，以免把“全部（含未来模型）”悄悄变成当前目录快照。请用 `models only ...` 明确指定完整名单，或先 `models none` 再逐个增加。

## 配置文件

在 `<home>/dsh-purge/opencode-config.json` 里增加 `modelPolicy`，**保留原有其他字段**：

```json
{
  "enabled": true,
  "modelPolicy": {
    "mode": "whitelist",
    "models": [
      "opencode/deepseek-v4.1-flash-free",
      "deepseek/deepseek-flash"
    ]
  }
}
```

全部模型：`"modelPolicy": { "mode": "all" }`。

无模型：`"modelPolicy": { "mode": "whitelist", "models": [] }`。

只按 **供应商 + 模型 ID 精确匹配**；同一个 ID 在另一家供应商下不会误命中。文件修改在下一次主请求读取，不需要重启。总开关/选择范围损坏时不注入，不会退回全开或覆盖原文件。

多个工作目录共用同一个绝对 `home` 时，总开关与名单共享；多个会话不会各建一份状态。开关和名单更改在同一个写入队列里更新，保留其他字段；同进程内并发修改不会相互覆盖。

## 旧配置的兼容规则

- **缺少 `modelPolicy`**：仍使用旧版 Flash 范围；DeepSeek 的 `deepseek-flash` 仍检查目录名称是 V4.1 Flash / 1017，不会因为装了新代码就自动扩大范围。
- **显式 all / whitelist**：不再有模型家族锁。白名单里的 `deepseek/deepseek-flash` 是选择该 ID，不是固定其背后的模型版本；如果供应商将来改变别名指向，仍会沿用这项显式选择。
- 在兼容默认范围上使用 `add/remove`，会将当前目录中符合旧范围的模型转成显式白名单，再增减条目。之后按显式 ID 匹配，不再做旧版别名名称校验。
- `models default` 恢复旧范围，但不改变总开关，也不删提示词。

## 验证和限制

保留原 Flash 用例，并增加全部模型、精确供应商白名单、命名空间 ID、空名单、增删、外部配置损坏、权限拒绝、跨目录共享及切换过程中的重新校验。

真实宿主隔离集成使用本地模拟供应商，覆盖多个供应商 ID 的请求路径，不调用真实 OpenAI/Anthropic/Google/DeepSeek 服务。**这些测试验证选择逻辑及请求隔离，不代表已经实测所有模型的提示词效果。**

关闭或移出名单只影响后续请求，不撤回已发出的调用、回答、费用和文件操作。所有原作者、来源链和许可说明继续适用。
