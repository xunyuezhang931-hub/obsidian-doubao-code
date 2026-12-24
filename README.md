# Doubaodian

**Doubaodian = Doubao + Obsidian**（仿 [Claudian](https://github.com/YishenTu/claudian) 把 Claude 与 Obsidian 合词的构词法）。它是一个把 **豆包 CLI** 接进 Obsidian 侧栏的第三方连接器——就像 Claudian 把 Claude Code 和 Obsidian 连接起来一样，Doubaodian 把豆包 CLI 和 Obsidian 连接起来。界面克制、干净，配色取自豆包蓝白（`#1664FF`）。

你的笔记库（vault）就是 AI 的工作目录：它可以读笔记、改文件、跑命令，每次工具调用都会以卡片呈现，涉及权限时弹窗确认。

> 仓库名 `obsidian-doubao-code` 和插件 ID `doubao-code` 为兼容已有安装与 BRAT 自动更新而保留；界面上显示的名称是 **Doubaodian**。

## 安装

- **用户安装指南（详细步骤 + 常见问题）**：[INSTALL.md](INSTALL.md)
- **让 AI 帮你装**：把 [AI-INSTALL.md](AI-INSTALL.md) 里的「可复制提示词」整段发给能操作你电脑的 AI。
- **BRAT（推荐）**：安装社区插件 BRAT 后，添加 Beta 插件 `xunyuezhang931-hub/obsidian-doubao-code`，再启用 **Doubaodian**。
- **手动**：从 [最新 Release](https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`，放到 `<你的 Vault>/.obsidian/plugins/doubao-code/`，重启 Obsidian 并在第三方插件里启用。

当前版本：[v0.4.0](https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/tag/v0.4.0)。前置条件：桌面版 Obsidian（≥ 1.5.0），以及已登录的豆包 CLI（`npm install -g @bytedance/doubao-cli`，然后 `doubao login`）。

### v0.4.0 更新

- **多个对话真正并行**：每个标签页独立维护自己的会话、流式消息和「发送 / 停止」状态；一个标签正在思考或跑工具时，可以切到其他标签继续提问或新建对话，后台标签跑完会弹出提示，标签上显示蓝点表示该对话仍在回复中。
- **划词浮动工具条**：在笔记里用鼠标选中一段文字，会弹出 Doubaodian 专属小工具条（莫比乌斯环 +「引用 / 解释 / 出题」）：
  - **引用**：把选中内容作为引用卡片放进右侧当前对话输入框，可以继续补充自己的问题再发送；引用卡片会标注来源笔记。
  - **解释 / 出题**：一键把引用内容和对应提示词发给 AI——「解释」会讲清含义、关键概念和逻辑（重点），「出题」先只出题、不直接给答案。
  - 引用卡片上还可以点「解释 / 出题 / 总结」，或点 × 取消引用。
- **引用按标签保存**：引用内容和草稿一样属于当前标签页，切换标签不会串；发送或取消引用后自动清空。

### v0.3.1 更新

- **修掉「回复到一半自动停止」**：v0.3.0 及更早版本在流式输出静默 3.5 秒后会自动发送 `session/cancel`，本意是给不返回结束标记的回合收尾；但推理模型（尤其 `xhigh` 推理强度）在两步之间经常静默思考 8～25 秒，工具调用完成后也可能等下一段输出，结果正常任务被拦腰截断。v0.3.1 改为完全由 `session/prompt` 的 `stopReason` 收尾，只在「连续 10 分钟没有任何会话更新」且没有运行中工具、没有权限弹窗时做兜底取消；想提前结束仍然点发送按钮（「停止」）。
- **正式改名 Doubaodian**：面板标题、设置页、Ribbon 与命令都从「Obsidian 连接器」改为 **Doubaodian**（Doubao + Obsidian，类似 Claudian 的合词命名）；仓库名与插件 ID 保持不变。

### v0.3.0 更新

- **多对话标签页（浏览器式）**：面板顶部新增对话标签栏，可以像浏览器标签页一样同时打开多个对话——点 `+` 新开标签，点标签切换，点 `×`（或鼠标中键）关闭；重开面板、切回侧栏或重载插件后自动恢复之前打开的标签页。
- **每个标签记住自己的 Obsidian 笔记**：每个对话标签会记住自己上次使用的笔记文件；切换标签时 Obsidian 自动切换到对应的笔记，回到哪个对话就看哪篇笔记。未发送的输入草稿也按标签分别保留。
- **第三方连接器措辞**：面板标题、设置页标题、命令与 Ribbon 名称改为「Obsidian 连接器 / Obsidian Connector」，不再把「豆包」当独立产品名使用，而是描述性地说明它「把豆包 CLI 与 Obsidian 连接起来」（参见下方「命名与致谢」）。

### v0.2.0 更新

- 换上豆包模型的**莫比乌斯环 Logo**：顶栏品牌标识、助手头像与空状态统一使用同一枚图标。
- 模型下拉框旁新增**推理强度**下拉框：根据当前模型支持的档位（低 / 中 / 高 / 超高 / 最大等）动态显示，设置里可配置新对话的默认推理强度。
- **Obsidian 对话**支持重命名和删除：悬停历史条目出现铅笔 / 垃圾桶按钮，删除前有二次确认；删除当前对话会自动新开一个对话。

## 特性

- **多对话标签页与并行运行**：顶部标签栏同时管理多个对话，多个标签可以同时运行、各自流式输出；历史抽屉里点击某个对话，会在新标签页打开（已打开则直接切过去）。
- **标签与笔记联动**：切换标签自动切回该对话上次使用的 Obsidian 笔记；编辑笔记时 `file-open` 事件会实时更新当前标签的关联文件。
- **划词工具条与引用卡片**：在笔记中选中文字后弹出 Doubaodian 专属浮动工具条，可一键引用到对话框、让 AI 解释或出题；引用后输入框上方显示来源笔记与「解释 / 出题 / 总结」按钮。
- **ACP 原生接入**：`doubao acp serve`，双向 JSON-RPC，流式输出（消息 + 思考过程 + 工具调用卡片）。
- **模型与推理强度**：动态读取豆包 ACP 会话的 `configOptions`，在下拉框里切换模型（Auto / 豆包 2.2 Turbo / DeepSeek / Kimi / Qwen / GLM … 以账号实际可用为准）和该模型支持的推理强度档位；设置里可设默认模型、默认推理强度。
- **权限模式**：总是询问 / 风险时询问 / 仅规划 / 全部允许，可随时切换；每次 `session/request_permission` 都有中文确认弹窗。
- **历史抽屉**（左上角 ☰）：
  - **Obsidian 对话**：本插件创建/使用过的 ACP 会话，可 `session/load` 回放并继续聊（在新标签页打开），也可重命名或删除；已在标签页中打开的对话会在左侧显示标记。
  - **App 历史**：通过 `doubao --list --all --json` 读到的账号全部历史对话，支持搜索，点开以只读形式查看全文（`doubao --export`）。
- **启动行为**（设置里可选）：打开面板时「恢复上次的标签页」（默认）或「恢复标签页并额外新开一个对话」。
- **图片粘贴**：在输入框直接粘贴截图，保存到 `.doubao-code/attachments/` 并把路径发进对话（AI 可以用工具读图）。
- **Obsidian 原生外观**：自动适配亮/暗主题，lucide 图标，8px 圆角，无花哨渐变。

## 开发

```bash
npm install
npm run dev     # 监听构建
npm run build   # 类型检查 + 生产构建
```

构建产物是根目录的 `main.js`。推送到 `main` 后，GitHub Actions 会自动构建；如果 `manifest.json` 里的版本号对应的 Release 还不存在，会创建 `vX.Y.Z` Release 并上传 `main.js`、`manifest.json`、`styles.css`（见 `.github/workflows/release.yml`）。

## 已知限制

- 豆包 ACP 的 `promptCapabilities` 为空：不能把图片直接放进 prompt 消息里，但 AI 可以通过读文件工具读取 vault 里的图片/PDF。本插件通过「粘贴 → 存盘 → 给路径」绕过这一点。
- 豆包 App 里的**老对话**（数字 ID）不能用 ACP `session/load` 续聊（返回 `-32002 Resource not found`），所以历史抽屉里它们目前是只读查看；「带上下文新开对话」在路线图上。
- CLI 的每个会话都会出现在豆包 App 的对话列表里（CLI 本身没有关闭这个的开关）。
- 回合结束以 CLI 返回的 `session/prompt` 响应为准；如果 CLI 异常地一直不返回，插件会在连续 10 分钟完全静默且没有运行中工具/权限弹窗时取消兜底（v0.3.0 及更早版本是 3.5 秒，会误伤长思考，已在 v0.3.1 修复）。
- 豆包 CLI 的 ACP `configOptions` 没有暴露模型的上下文窗口长度，所以模型栏只能显示模型与推理强度，无法显示/设置上下文上限。
- 历史抽屉暂未实现本地置顶与项目分组（CLI 不提供对应能力，需要插件自己维护本地数据）。
- **语音对话暂未内置**：豆包 CLI 目前没有语音接口，ACP 的 `promptCapabilities` 也不支持音频流；后续若做，可行路线是本地朗读（TTS）、系统语音输入或外部 ASR/TTS 服务，而不是直接走 ACP。
- 划词工具条只在 Obsidian 桌面窗口的 Markdown 笔记中生效，选中内容会按原文（Markdown 源码）引用。

## 命名与致谢

- 本项目的界面风格与侧栏交互灵感来自 [Claudian](https://github.com/YishenTu/claudian)（作者 Yishen Tu）以及 Anthropic 的 Claude Code；Doubaodian 是独立的第三方实现，与 Claude、Claudian 项目没有隶属或官方关联；「Doubaodian」这个名字也是仿 Claudian 的「Claude + Obsidian」合词方式，把 Doubao 与 Obsidian 合在一起。
- 「豆包 / Doubao」只在插件名称（Doubaodian）与描述所连接的 CLI（`doubao` 命令、豆包 CLI 路径等）时做描述性使用，表示本插件连接的是这个 CLI，不代表字节跳动或豆包官方。插件内的莫比乌斯环图标取自公开图标库 lobe-icons，相关权利归原权利人所有。仓库名与插件 ID 为兼容升级而保留。
- 本项目不包含 Claude Code 的源代码或 Claude/Anthropic 的商标素材；如相关项目有单独许可条款，请以其仓库说明为准。

## License

MIT