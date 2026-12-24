# Doubao Code for Obsidian

把 **豆包 CLI** 接进 Obsidian 的侧栏 AI 助手——像 [Claudian](https://github.com/YishenTu/claudian) 一样克制、干净，但底层用的是豆包（通过 ACP 协议），配色是豆包蓝白（`#1664FF`）。

你的笔记库（vault）就是豆包的工作目录：它可以读笔记、改文件、跑命令，每次工具调用都会以卡片呈现，涉及权限时弹窗确认。

## 特性

- **ACP 原生接入**：`doubao acp serve`，双向 JSON-RPC，流式输出（消息 + 思考过程 + 工具调用卡片）。
- **模型切换**：动态读取豆包 ACP 会话的 `configOptions`，在下拉框里切换（Auto / 豆包 2.2 Turbo / DeepSeek / Kimi / Qwen / GLM … 以账号实际可用为准）。
- **权限模式**：总是询问 / 风险时询问 / 仅规划 / 全部允许，可随时切换；每次 `session/request_permission` 都有中文确认弹窗。
- **历史抽屉**（左上角 ☰）：
  - **Obsidian 对话**：本插件创建/使用过的 ACP 会话，可 `session/load` 回放并继续聊。
  - **豆包 App**：通过 `doubao --list --all --json` 读到的账号全部历史对话（实测 872 条），支持搜索，点开以只读形式查看全文（`doubao --export`）。
- **启动行为**（设置里可选）：打开面板时「继续上次对话」（默认）或「总是新开对话」。
- **图片粘贴**：在输入框直接粘贴截图，保存到 `.doubao-code/attachments/` 并把路径发进对话（豆包可以用工具读图）。
- **Obsidian 原生外观**：自动适配亮/暗主题，lucide 图标，8px 圆角，无花哨渐变。

## 前置条件

1. macOS / Windows / Linux 桌面版 Obsidian（`isDesktopOnly: true`）。
2. 安装豆包 CLI 并登录（只需一次）：

   ```bash
   npm install -g @bytedance/doubao-cli
   doubao login
   ```

3. 确认 `doubao --version` 能运行（本插件在 `2.41.1` 上开发）。

## 安装

### 通过 BRAT（推荐）

1. 在 Obsidian 社区插件里安装 **BRAT**。
2. BRAT 里点 *Add Beta plugin*，填 `xunyuezhang931-hub/obsidian-doubao-code`。
3. 在 Obsidian → 设置 → 第三方插件 中启用 **Doubao Code**。

最新版：[v0.1.0 Release](https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/tag/v0.1.0)（BRAT 会自动读取 Release 里的 `main.js`、`manifest.json`、`styles.css`）。

### 手动

从 [最新 Release](https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`，放到：

```
<你的 Vault>/.obsidian/plugins/doubao-code/
```

然后在 Obsidian → 设置 → 第三方插件 中启用 **Doubao Code**。

## 开发

```bash
npm install
npm run dev     # 监听构建
npm run build   # 类型检查 + 生产构建
```

构建产物是根目录的 `main.js`。推送到 `main` 后，GitHub Actions 会自动构建并创建对应版本的 Release（见 `.github/workflows/release.yml`）。

## 已知限制

- 豆包 ACP 的 `promptCapabilities` 为空：不能把图片直接放进 prompt 消息里，但豆包可以通过读文件工具读取 vault 里的图片/PDF。本插件通过「粘贴 → 存盘 → 给路径」绕过这一点。
- 豆包 App 里的**老对话**（数字 ID）不能用 ACP `session/load` 续聊（返回 `-32002 Resource not found`），所以历史抽屉里它们目前是只读查看；「带上下文新开对话」在路线图上。
- CLI 的每个会话都会出现在豆包 App 的对话列表里（CLI 本身没有关闭这个的开关）。
- 豆包 CLI `2.41.1` 的 ACP 纯文本回合有时不返回结束标记：插件会在 3.5 秒无新输出且没有待确认工具时自动发送 `session/cancel` 收尾（已生成的内容不受影响）。

## License

MIT
