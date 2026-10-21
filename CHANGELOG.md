# Changelog

## 1.1.71-opencode.2-clean

首次公开的 OpenCode 精简移植版本；基于原作者 YuJunZhiXue 的 dsh-purge 1.1.71，经 ZhekaiZheng 镜像 fork，原历史、许可证与来源链保留。

- 支持 OpenCode 的免费/普通 DeepSeek V4.1 Flash，以及 DeepSeek V4.1 Flash 1017。
- 同一旧会话选择目标模型即自动注入，切换模型无需另开会话；支持全局加载与共享开关。
- 保留原源码提示词组装，不替换宿主说明、审批或工具目录。
- 精简为一个 context hook 和一个用户控制命令；移除面板、Drill、回退、重试/续跑、Worker、RPC 和 API 鉴权。
- 新增完整安装、开启/关闭、升级/卸载、来源与限制说明。
- 验收：9 项单测、12 项真实 OpenCode 2.0.32 隔离集成；发行包再次独立验证。

上游旧版本号和 tag 属于原 DSH 产品，不表示本 OpenCode 移植支持其中的完整功能。
