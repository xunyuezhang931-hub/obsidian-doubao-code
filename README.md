# Doubao Code for Obsidian

把 **豆包 CLI** 接进 Obsidian 的侧栏 AI 助手——像 [Claudian](https://github.com/YishenTu/claudian) 一样克制、干净，但底层用的是豆包（通过 ACP 协议），配色是豆包蓝白（`#1664FF`）。

你的笔记库（vault）就是豆包的工作目录：它可以读笔记、改文件、跑命令，每次工具调用都会以卡片呈现，涉及权限时弹窗确认。

## 安装

- **用户安装指南（详细步骤 + 常见问题）**：[INSTALL.md](INSTALL.md)
- **让 AI 帮你装**：把 [AI-INSTALL.md](AI-INSTALL.md) 里的「可复制提示词」整段发给能操作你电脑的 AI。
- **BRAT（推荐）**：安装社区插件 BRAT 后，添加 Beta 插件 `xunyuezhang931-hub/obsidian-doubao-code`，再启用 **Doubao Code**。
- **手动**：从 [最新 Release](https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`，放到 `<你的 Vault>/.obsidian/plugins/doubao-code/`，重启 Obsidian 并在第三方插件里启用。

当前版本：[v0.2.0](https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/tag/v0.2.0)。前置条件：桌面版 Obsidian（≥ 1.5.0），以及已登录的豆包 CLI（`npm install -g @bytedance/doubao-cli`，然后 `doubao login`）。

### v0.2.0 更新

- 换上豆包模型的**莫比乌斯环 Logo**：顶栏品牌标识、助手头像与空状态统一使用同一枚图标。
- 模型下拉框旁新增**推理强度**下拉框：根据当前模型支持的档位（低 / 中 / 高 / 超高 / 最大等）动态显示，设置里可配置新对话的默认推理强度。
- **Obsidian 对话**支持重命名和删除：悬停历史条目出现铅笔 / 垃圾桶按钮，删除前有二次确认；删除当前对话会自动新开一个对话。

## 特性

- **ACP 原生接入**：`doubao acp serve`，双向 JSON-RPC，流式输出（消息 + 思考过程 + 工具调用卡片）。
- **模型与推理强度**：动态读取豆包 ACP 会话的 `configOptions`，在下拉框里切换模型（Auto / 豆包 2.2 Turbo / DeepSeek / Kimi / Qwen / GLM … 以账号实际可用为准）和该模型支持的推理强度档位；设置里可设默认模型、默认推理强度。
- **权限模式**：总是询问 / 风险时询问 / 仅规划 / 全部允许，可随时切换；每次 `session/request_permission` 都有中文确认弹窗。
- **历史抽屉**（左上角 ☰）：
  - **Obsidian 对话**：本插件创建/使用过的 ACP 会话，可 `session/load` 回放并继续聊，也可重命名或删除。
  - **豆包 App**：通过 `doubao --list --all --json` 读到的账号全部历史对话（实测 872 条），支持搜索，点开以只读形式查看全文（`doubao --export`）。
- **启动行为**（设置里可选）：打开面板时「继续上次对话」（默认）或「总是新开对话」。
- **图片粘贴**：在输入框直接粘贴截图，保存到 `.doubao-code/attachments/` 并把路径发进对话（豆包可以用工具读图）。
- **Obsidian 原生外观**：自动适配亮/暗主题，lucide 图标，8px 圆角，无花哨渐变。

## 开发

```bash
npm install
npm run dev     # 监听构建
npm run build   # 类型检查 + 生产构建
```

构建产物是根目录的 `main.js`。推送到 `main` 后，GitHub Actions 会自动构建；如果 `manifest.json` 里的版本号对应的 Release 还不存在，会创建 `vX.Y.Z` Release 并上传 `main.js`、`manifest.json`、`styles.css`（见 `.github/workflows/release.yml`）。

## 已知限制

- 豆包 ACP 的 `promptCapabilities` 为空：不能把图片直接放进 prompt 消息里，但豆包可以通过读文件工具读取 vault 里的图片/PDF。本插件通过「粘贴 → 存盘 → 给路径」绕过这一点。
- 豆包 App 里的**老对话**（数字 ID）不能用 ACP `session/load` 续聊（返回 `-32002 Resource not found`），所以历史抽屉里它们目前是只读查看；「带上下文新开对话」在路线图上。
- CLI 的每个会话都会出现在豆包 App 的对话列表里（CLI 本身没有关闭这个的开关）。
- 豆包 CLI `2.41.1` 的 ACP 纯文本回合有时不返回结束标记：插件会在 3.5 秒无新输出且没有待确认工具时自动发送 `session/cancel` 收尾（已生成的内容不受影响）。
- 豆包 CLI 的 ACP `configOptions` 没有暴露模型的上下文窗口长度，所以模型栏只能显示模型与推理强度，无法显示/设置上下文上限。
- 历史抽屉暂未实现本地置顶与项目分组（CLI 不提供对应能力，需要插件自己维护本地数据）。

## 致谢与声明

- 本项目的界面风格与侧栏交互灵感来自 [Claudian](https://github.com/YishenTu/claudian)（作者 Yishen Tu）以及 Anthropic 的 Claude Code；Doubao Code 是独立的第三方实现，与 Claude、Claudian 项目没有隶属或官方关联。
- Doubao（豆包）是字节跳动的产品；本插件是社区作品，不代表豆包官方。
- 本项目不包含 Claude Code 的源代码或 Claude/Anthropic 的商标素材；如相关项目有单独许可条款，请以其仓库说明为准。

## License

MIT