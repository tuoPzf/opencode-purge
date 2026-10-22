# 当前版本

## 1.1.71-opencode.5-diagnostics

- 保留原提示词生成物和黄金哈希、旧开关/白名单命令、配置字段和原生审批；不部署或修改当前安装。
- 详细 status：已加载/宿主与插件版本、配置有效性、模型匹配、最近 Hook 组装及 SHA-256/字节数、固定脱敏错误码；坏配置仍可诊断。
- 修复同一 event 重复/并发进入 Hook 时叠加注入；不改原输入数组，不按文字误删宿主/其他插件段落。
- 运行时配置发生竞态时最多重建一次，持续变化则跳过；读取失败不污染原上下文；恢复后下一请求自动生效。
- OpenCode 适配边界去掉 DSH 自动生成、无法插值的目录 suffix，保留原源码及用户自定义占位文字。
- 精确拆分 provider/model 匹配，避免斜杠命名空间碰撞；目录故障时 all/none/default/off 无需扫描模型目录。
- 按需 refusal 检查与一次空响应的人工复核说明；不确定为 unknown，原生 content-filter 仅报告；自动请求/重试为 0，不重放工具、不劫持原生重试。
- 34 项单测、24 项真实 OpenCode 2.0.32 隔离集成，新增真实工具续接、linked child、压缩、测试宿主重启恢复、命令 inbox 和诊断脱敏验证。
- CI 配置跨平台单测和固定宿主 Linux 集成；远端尚未运行。公开说明 synthetic 回执先进入 pending inbox，不承诺各客户端即时显示。
- 增加证据审计、诊断排障、默认关闭示例与回到稳定版方法；上游署名/许可原样保留。
- 发布验收固定 Git LF 换行，避免 Windows 检出转换导致上游哈希校验失败；不降低原始哈希校验要求。

## 1.1.71-opencode.4-models

- 原 dsh-purge 1.1.71 的非官方 OpenCode V2 精简移植；原作者 YuJunZhiXue、完整来源链与原始许可声明保留。
- 全模型可选及精确 providerID/modelID 白名单，不再硬锁 Flash；支持 OpenCode 免费 Flash、DeepSeek Flash 1017、Pro 等正常可用的会话模型。
- `/purge models list|all|only|add|remove|none|default` 管理范围，总开关独立，不会因改名单自动开启。
- 缺少显式范围时保持保守 Flash 兼容范围；损坏配置不回退为全开。
- 原提示词核心不变；保留宿主说明、工具和原生审批，不移植 DSH 二进制补丁。
- 无面板、RPC、Drill、历史回退、自动重试/续跑、Worker 或 API 凭据读取。
- 15 项单测、16 项真实宿主隔离集成；独立发行包再次验证。

本仓库只提供当前发行入口。旧安装包、旧 Release 和旧版本标签不再维护或提供；保留原作者 Git 历史、LICENSE、原 README 与镜像说明用于署名和溯源。
