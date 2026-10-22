# Changelog

## Unreleased — model-whitelist

- 仅本地源码开发，未推送/发布，也未修改本机现用安装或用户状态。
- 扩展为所有可用于 OpenCode 会话主请求的模型可选，支持 `modelPolicy` 的 all / whitelist 两种模式。
- 新增 `/purge models list|all|only|add|remove|none|default`，精确按 providerID/modelID 选择、共享开关与白名单，不自动启用。
- 缺少新配置时保持旧 Flash 范围，显式选择后才扩大；损坏配置不回退为全开。
- 继续保留原生审批、工具与宿主上下文；原提示词处理核心不变，不恢复 DSH 二进制补丁。

## 1.1.71-opencode.3-clean

- 开发依赖锁文件改用公开 `registry.npmjs.org` 地址，修复外部构建与 GitHub CI 无法解析原镜像的问题。
- 保留全部依赖版本与 integrity；运行时代码与 `.2-clean` 完全相同，用户配置和提示词无需迁移。
- 推荐新的源码安装和下载使用本版本；原 `.2-clean` 运行包不受此开发依赖问题影响。

## 1.1.71-opencode.2-clean

首次公开的 OpenCode 精简移植版本；基于原作者 YuJunZhiXue 的 dsh-purge 1.1.71，经 ZhekaiZheng 镜像 fork，原历史、许可证与来源链保留。

- 支持 OpenCode 的免费/普通 DeepSeek V4.1 Flash，以及 DeepSeek V4.1 Flash 1017。
- 同一旧会话选择目标模型即自动注入，切换模型无需另开会话；支持全局加载与共享开关。
- 保留原源码提示词组装，不替换宿主说明、审批或工具目录。
- 精简为一个 context hook 和一个用户控制命令；移除面板、Drill、回退、重试/续跑、Worker、RPC 和 API 鉴权。
- 新增完整安装、开启/关闭、升级/卸载、来源与限制说明。
- 验收：9 项单测、12 项真实 OpenCode 2.0.32 隔离集成；发行包再次独立验证。

上游旧版本号和 tag 属于原 DSH 产品，不表示本 OpenCode 移植支持其中的完整功能。
