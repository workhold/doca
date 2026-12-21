# 评论表情回应与快捷键

[English](pending-comment-reactions.md)

点击文档评论或回复旁的点赞图标选择表情，点击已有表情可跟评或撤回。按 Enter 发送评论、回复或保存编辑，按 Shift+Enter 换行。

请先备份数据库，再同步更新 Web 和全部服务实例。启动时在现有兼容代内新增空表 `comment_reactions`，原评论和点赞保持不变。如需降级，先保全后续写入并另行评审恢复方案。见[升级规范](../database-schema-evolution.zh-CN.md#评论表情回应)与[本地验证](../../specs/082-comment-reactions/validation.md)。
