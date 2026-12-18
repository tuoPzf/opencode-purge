# 安装与升级

## 要求

- OpenCode V2。当前真实宿主验收版本为 **2.1.4**，不把当前文档当成对所有历史版本的兼容保证。
- Node.js **22.13+** 用于命令行开发测试；运行模块由 OpenCode 加载，无第三方运行依赖。
- 本地持久插件目录与独立数据目录。

## 从项目站安装

1. 打开 `opencode-purge` 项目发布页，选择 `main` 分支。
2. 登录后下载该分支的源码 ZIP，或下载完整 Git bundle 自行恢复。公开阅读不要求登录。
3. 解压到长期保留目录。检查 `package.json` 版本为 `0.7.0-dev.1`；旧 Release 0.5.1 是历史版本。
4. 在 OpenCode 配置的 `plugins` 数组中添加本地插件目录，其他字段不变：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-purge",
      "options": { "home": "/absolute/path/to/purge-data" }
    }
  ]
}
```

目录是示例占位，不要原样复制。`home` 是插件数据目录，不是源码目录。未设置时，使用当前 OpenCode Location 下的 `.opencode/opencode-purge`。

5. 等待配置热加载，查看插件状态和服务端日志。默认总开关为关闭。用 `/purge models list` 核对精确模型 ID，配置名单后再 `/purge on`。

不需要运行上游安装器、`npm install`、重新构建或修改 OpenCode 二进制。

## 升级

保留原数据目录。推荐把新版解压到一个新版本目录，只切换 `plugins[].package`，`options.home` 保持原值。这样不会混用旧模块，也保留了回滚入口。

用户开关、白名单和自定义提示词不会因为替换程序而自动重置。旧版写入 `dsh-purge/opencode-config.json` 的配置仍可只读回退，后续保存写到新的 `opencode-purge/opencode-config.json`。

新版管理命令改为日志回执，不再生成 synthetic 消息。旧聊天中的回执不自动删除，也不通过重写历史清理。

## 卸载与回滚

- 临时关闭：`/purge off`，保留程序和配置。
- 卸载：从插件数组移除这一项，等待热卸载；不删除其他插件或用户数据。
- 回滚：将这一项切回保留的旧程序目录。恢复配置前检查是否已有后续修改，不要盲目用旧备份覆盖。

不要为正常配置变化重启共享服务。若插件加载失败，检查日志中的固定错误码以及路径、权限、版本；不要用删除数据库或放宽审批代替排查。
