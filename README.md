# Markmap Editor · Codex 版

在 Codex 对话旁打开 Markdown，用脑图整理结构，切回源码继续写作。**纯文本、Markdown 分栏预览、交互脑图**共用同一份草稿和撤销历史，保存后仍是普通的 Markdown 文件。

本项目从 [DSH Markmap Editor v1.4.0](https://github.com/dubykun888/dsh-markmap-editor/tree/8854541acd0c23d9e0ed6c1aa934a25d2156b6af) 移植，独立维护。沿用原版编辑模型、文件保护机制、视觉设计和 [MITNC-1.0](LICENSE) 许可。

![选中图片主题后，在右侧检视器中调整标题与层级](docs/mindmap.png)

## 安装到 Codex

本机需要 Node.js 22.13 或更高版本，并且 Codex 进程能在 PATH 中找到 `node`。插件自带打包好的前端，使用时无需安装 npm 依赖。

在支持插件命令的 Codex CLI 中运行以下两行，然后新开一个本地会话。

```sh
codex plugin marketplace add dubykun888/markmap-editor-codexedition
codex plugin add markmap-editor@dubykun-plugins
```

如果已经克隆本仓库，可以在仓库根目录将第一条命令换成 `codex plugin marketplace add .`。也可以在桌面插件目录中选择 **dubykun888 → Markmap Editor** 并安装。使用 `codex plugin list` 和 `codex mcp list` 检查插件和 `markmap` 服务。

## 试一试

在项目会话中输入任意一条请求。

- `用 Markmap Editor 打开当前项目的 README.md，切到脑图模式。`
- `打开 Markmap 工作台，我想新建一份会议纪要。`
- `用 Markmap 打开 image-atlas 样例，看看图片怎样显示在节点里。`

在提供 [MCP Apps 扩展](https://developers.openai.com/plugins/build/extensions) 的桌面宿主里，可从会话侧栏打开工作台，或为 `.md`、`.markdown`、`.mdown`、`.mkd` 文件选择 Markmap Editor。打开单个文件时，插件只编辑获准的文档，可预览其所在目录树里的图片。要浏览整个项目或在其中新建文档，请从项目会话打开工作台。工作台还可手动打开 UTF-8 的 `.txt`。

选中节点，点击 **引用到 Codex**，把标题、文件路径、行号和整段子树原文放进当前对话草稿。你可以继续补问题或移除引用，插件不会发送消息。引用正文最多 12,000 个 UTF-16 代码单元，截断时会提示。

桌面入口、文件关联和草稿引用取决于宿主支持。Codex CLI 或不渲染面板的客户端可以让技能打开内置浏览器，或使用下方的本地启动命令。浏览器模式提供 **复制引用**，需手动粘贴到对话。插件不改动 Codex 自带的预览工具栏和标签菜单。

## 编辑

可下载[脑图快捷键速查表](docs/shortcuts.pdf)，或直接在编辑器中打开[可编辑的 Markdown 原稿](docs/shortcuts.md)。速查表用本插件导出，可以试着放大、选择文字或从书签跳转。

脑图首次打开时会适应画布。平移或缩放后，增删、移动、改名、撤销和重做都会保留当前视角。切到源码编辑再回到同一份脑图，也能继续从原位置操作。需要查看全图时，点击 **适应画布**。

脑图工具栏的 **自动对齐** 默认关闭，保留原有的紧凑排版。开启后，每一层的主题按左边缘对齐到同一列，文本框最宽 240 像素，长标题自动换行。换行只影响显示，Markdown 原文和撤销历史都不会改变。可用本地存储时，编辑器会记住开关状态。

**查找主题** 时，按 Ctrl 或 Cmd + F，输入标题中的文字即可高亮匹配项。按 Enter 或 Shift + Enter 循环定位，F2 直接改名，Esc 返回画布。查找、点击大纲或用方向键选择主题时，编辑器只展开目标路径上必要的分支，保留缩放比例。

**连续录入** 时，在标题框里写好一个主题，按 Ctrl 或 Cmd + Enter 确认并添加同级主题，按 Ctrl 或 Cmd + Shift + Enter 确认并添加子主题。新标题会自动全选，可直接输入。当前主题是唯一根节点时，两种操作都添加子主题。一次撤销可以同时撤回改名和新增。

| 操作 | 快捷键 |
| --- | --- |
| 纯文本 / Markdown / 脑图 | Ctrl 或 Cmd + 1 / 2 / 3，浏览器占用时用 Alt + 1 / 2 / 3 |
| 保存 | Ctrl 或 Cmd + S |
| 查找主题 / 打开导出窗口 | Ctrl 或 Cmd + F / Ctrl 或 Cmd + Shift + E |
| 撤销 / 重做 | Ctrl 或 Cmd + Z / Shift + Z，也可用 Ctrl + Y 重做 |
| 在同级间移动选择 / 选父节点或首个子节点 | ↑ ↓ / ← → |
| 勾选或取消任务 | 点击脑图中的复选框，或选中任务后按空格 |
| 添加子主题 / 同级主题 | Tab / Ctrl 或 Cmd + Enter |
| 提升 / 降级 | Shift + Tab 或 Alt + ← / Alt + → |
| 上移 / 下移 | Alt + ↑ / ↓ |
| 标题末尾编辑 / 全选改名 | Enter / F2 或双击 |
| 直接覆盖标题 / 取消选择 | 输入单个可打印字符 / Esc |
| 删除主题 | Delete 或 Backspace |

中文输入法请先按 Enter 或 F2。节点检视器还可切换任务状态、查看大纲和操作提示。Markdown 支持格式化工具栏、仅编辑、分栏、仅预览。三种模式都支持明暗主题和窄窗口。

![Markdown 分栏模式同步显示相对路径图片和源码](docs/markdown.png)

## 导出脑图

在脑图工具栏点击 **导出**，选择 **PNG 图片** 或 **PDF 矢量文档**。同一工作台会记住上次成功导出的格式。配色每次默认跟随 Codex，也可只对这次导出选择 **亮色** 或 **暗色**。如果宿主没有提供配色，或你在浏览器里使用编辑器，默认跟随系统。

导出使用当前草稿和排版，包含视口外的所有已展开节点，隐藏在折叠分支内的内容不会导出。导出不改变缩放、平移和 Markdown 文件。

**单页 PDF** 用矢量路径绘制分支和任务框，嵌入绘制标题所需的字形。放大后线条和文字依然清晰。可在阅读器中选中、搜索、复制文字，也能通过书签按主题层级跳转。常见本地 SVG 插图也会保留路径和文字，照片和含复杂效果的插图按图片嵌入。详见[导出限制](plugin/docs/LIMITS.md#导出)。

- 从项目打开时，导出文件保存在源文档旁。已有同名文件会保留，新文件自动追加编号。
- 通过单文件查看器打开时，导出文件保存在插件数据目录的 `exports` 子目录。完成后可在弹窗内复制完整路径。
- 独立浏览器模式使用浏览器下载。无法读取像素的图片会以替代文字显示，导出后会提示。

## 单独运行

克隆后在仓库根目录运行，打开终端输出的本机链接。每条命令都是独立的启动示例。

```sh
node plugin/scripts/markmap.mjs --sample image-atlas --lang zh
node plugin/scripts/markmap.mjs --root ./notes --file plan.md --mode mindmap
node plugin/scripts/markmap.mjs --root . --documents --mode markdown --port 0
```

- `--root` 可重复使用，默认是当前工作目录。相对文件路径从第一个根目录解析。目录和指定文件应已存在，新文件可在界面里创建。
- `--documents` 加入用户目录下的 Documents。样例首次使用时复制到插件数据目录，独立启动时默认位于 `~/.markmap-editor/samples`，再次打开不会覆盖修改。
- 仅监听 `127.0.0.1`。每次启动生成一个私密链接，持有链接的本机程序可访问该会话的文件。请勿分享或转发端口。默认优先复用同一项目的端口以保留最近记录，端口被占用时自动换端口。
- 保存后按 Ctrl+C 停止。连续两小时没有有效请求，服务自动关闭。已打开文件的页面会定期检查磁盘变化。
- 编辑器不自动保存。检测到外部修改时可载入磁盘版本，或明确选择覆盖。保存依赖可写目录和硬链接支持，部分沙箱或网络盘会阻止写入。冲突、恢复副本、图片及大小限制见[使用边界](plugin/docs/LIMITS.md)。

## 开发和验证

```sh
npm ci
npm run build
npm run typecheck
npm test
npm run test:browser
```

浏览器测试使用本机 Chrome 或 Edge。也可以将 `MARKMAP_BROWSER` 设为 Chromium 可执行文件路径。测试在临时副本中操作文件，模拟剪贴板和宿主消息，不接触真实对话。`tools/panel-smoke.mjs` 在沙箱 iframe 内运行打包后的 UI，连接真实的本地 stdio 服务，并由测试程序模拟桌面宿主。

- [插件目录清单](.agents/plugins/marketplace.json) 与 [插件包](plugin/plugin.json) 使用 [Codex 官方插件布局](https://developers.openai.com/plugins/build/plugins)。
- [MCP 服务](plugin/scripts/mcp.mjs) 提供会话和文件入口，客户端通过 [MCP Apps 桥接](plugin/client/src/bridge.ts) 访问文件操作。直接打开文档时，宿主提供的文件路径优先于任何显示名称。
- [浏览器服务](plugin/host/index.js) 和 MCP 共用[文件服务](plugin/host/files.js)。[结构化编辑模型](plugin/core/API.md) 负责把主题改动映射回源码。
- 发布前重新构建并提交 `plugin/client/dist/client.js`、`plugin/host/vendor/` 和随插件分发的许可文件。PDF 导出使用[内置字体](plugin/fonts/README.md)，首次导出时在本机提取所需字形。

## 许可

Copyright (c) 2026 dubykun888。项目采用 **MIT + NO CLAUDE License (MITNC-1.0)**，标识符为 `LicenseRef-MITNC-1.0`。完整条款及排除范围见 [LICENSE](LICENSE)。第三方组件按各自的[许可证和版权声明](THIRD_PARTY_NOTICES.md)分发。
