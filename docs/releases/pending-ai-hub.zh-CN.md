# 待发布说明

Doca AI Hub 统一管理员管理的 AI 连接、模型、六个能力槽位、联网服务和对话默认策略。管理员在「管理中心 → AI 能力 → Doca AI Hub」中添加直连厂商或标准外部网关，检测协议，获取模型 ID，并在绑定前逐项测试能力。一个连接可以包含多个模型。连接的来源地址、基础路径和协议不可修改，密钥按连接使用 CAS 轮换，且不会触发向量索引重建。

六个槽位是主对话、搜索总结、图片识别、图片生成、向量化和检索重排。图片生成保留 generate、reference、edit 三种操作覆盖。搜索总结未绑定时回退到主对话。models.dev 离线目录仅供参考，只有显式刷新才会访问它。发现模型和能力测试可能将数据发送到指定服务并产生费用，确认前请核对接收方和外发内容。

旧 `account_settings(ai)` 仍作为只读回退。Hub 会先显示脱敏预览，管理员明确确认后才执行幂等导入。按导入回执回滚时只解除该批次的 Hub 绑定，并保留旧 JSON、用量、审计、会话和索引。

[数据库升级说明](../database-schema-evolution.zh-CN.md#doca-ai-hub)在 SQLite 和 PostgreSQL 17/18 现有兼容代际内新增五张 AI Hub 表。`ai_hub_models` 是可写的 Connection → Models 真相源，`ai_hub_catalog` 保留为只读的 models.dev 快照和历史过渡表。启动时保留原有厂商密钥和向量。升级前一并备份数据库、文件、配置、原有凭据主密钥和索引。[部署说明](../deployment.zh-CN.md#doca-ai-hub)记录可选企业来源限制以及始终启用的 SSRF/DNS pin 防护。
