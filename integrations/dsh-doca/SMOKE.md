# 真实 DSH 冒烟清单

在一台装了 DSH 桌面端（`>=0.2.2-rc.2 <0.3.0`，预发布号必须写进范围）的机器上，用 `dsh plugin --profile <name> add <本包 tarball>` 装上 `@smartdoca/dsh-doca` 后按本清单走一遍。每一项记通过 / 失败 / 跳过。

源码桌面端（`deepseek-harness` 仓库的 Harness Dev，不用已安装的 DeepSeek Harness.app）已在隔离的开发 home 里启动，插件 `@smartdoca/dsh-doca@0.1.0-dev.4` 装上后没有再报 `did not activate`。开始页入口的 `guide` 必须是带 `id` / `order` / `title()` 的数组，对象形式会让界面半部加载失败。访问令牌还没写进这个开发 home，所以下面的读写步骤还没在这个窗口里走过。

1. 安装后 DSH 启动，未配置时界面与原版一致。
2. 填写站点地址和 `DOCA_MCP_TOKEN` 后，工具列表出现 `mcp__doca__doca_tools` 等 6 个元工具（不是 63/72 个助手工具）。
3. 对 DSH 说「在 Doca 里搜测试」：模型能调用 Doca 工具并返回结果。
4. 让 DSH 删除一个测试文件：确认卡片弹出，Esc 拒绝后文件仍在；再放行后文件消失。
5. 开始页出现「Doca 文档」格子；点开后能搜索并点结果打开文档标签页。
6. 富文本 / Markdown 文档在右侧栏可读；表格 / 演示显示结构。
7. 「在侧栏浏览器中打开」新增浏览器标签页而不是替换；关掉能回到文档标签页。
8. `doca_put_files` 把工作区一个文本文件传进 Doca；`doca_get_file` 能取回同一内容。
9. 二进制文件的 `doca_get_file` 说明取不了，并给出 Doca 文件 id。
10. 关掉或卸载插件后，开始页格子、工具、技能都消失。
11. 深色主题下文案可读。
12. 英文界面下没有残留中文（文档内容除外）。

未覆盖（需另测）：画板 `canvas_view` 真实画面、公司服务 `userId`、申请访问走完、对话里的操作记录行、`@` 引用菜单。
