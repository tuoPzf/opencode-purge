# 当前版本

## 1.1.71-opencode.4-models

- 原 dsh-purge 1.1.71 的非官方 OpenCode V2 精简移植；原作者 YuJunZhiXue、完整来源链与原始许可声明保留。
- 全模型可选及精确 providerID/modelID 白名单，不再硬锁 Flash；支持 OpenCode 免费 Flash、DeepSeek Flash 1017、Pro 等正常可用的会话模型。
- `/purge models list|all|only|add|remove|none|default` 管理范围，总开关独立，不会因改名单自动开启。
- 缺少显式范围时保持保守 Flash 兼容范围；损坏配置不回退为全开。
- 原提示词核心不变；保留宿主说明、工具和原生审批，不移植 DSH 二进制补丁。
- 无面板、RPC、Drill、历史回退、自动重试/续跑、Worker 或 API 凭据读取。
- 15 项单测、16 项真实宿主隔离集成；独立发行包再次验证。

本仓库只提供当前发行入口。旧安装包、旧 Release 和旧版本标签不再维护或提供；保留原作者 Git 历史、LICENSE、原 README 与镜像说明用于署名和溯源。
