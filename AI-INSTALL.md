# Doubaodian · AI 安装说明

这份文件有两部分：

1. **可复制提示词**：把代码块里的内容整段发给能操作你电脑的 AI（例如豆包电脑版、Claude Code、Cursor 等），它就能照着安装。
2. **给 AI 的执行参考**：AI 需要知道的路径、命令、验证步骤和安全边界。

---

## 可复制提示词

```text
请帮我在我的电脑上安装 Obsidian 插件 Doubaodian（Doubao + Obsidian 的合词名，仓库名 obsidian-doubao-code，插件 ID doubao-code；它是把本机豆包 CLI 通过 ACP 接入 Obsidian 的第三方连接器，类似 Claudian 连接 Claude Code 与 Obsidian）。

仓库：https://github.com/xunyuezhang931-hub/obsidian-doubao-code
最新 Release：https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest

请按以下要求做：
1. 先检查我的系统、是否装了桌面版 Obsidian，以及我的 Obsidian vault 路径。
2. 检查豆包 CLI：
   - 运行 `doubao --version`；如果没安装，运行 `npm install -g @bytedance/doubao-cli`。
   - 检查登录状态（如 `doubao auth status --verify`）；如果未登录，让我本人执行 `doubao login` 扫码/点链接，不要替我登录，也不要向我索要账号密码或验证码。
3. 安装插件（手动方式最稳妥）：
   - 从最新 GitHub Release 下载 main.js、manifest.json、styles.css 这三个文件（如果 curl 下载失败，告诉我浏览器下载链接）。
   - 放到 `<我的 vault>/.obsidian/plugins/doubao-code/`，不要改动其他插件和我的笔记。
   - 检查 manifest.json 里 id 是 `doubao-code`、version 是有效版本号。
4. 启用插件：
   - 如果 Obsidian 正在运行，优先让我在「设置 → 第三方插件」里启用 Doubaodian（插件 ID 是 doubao-code），或告诉我重启 Obsidian 后启用。
   - 如果 Obsidian 没运行，可以在备份 `.obsidian/community-plugins.json` 后，把 `doubao-code` 追加到该 JSON 数组里（保留原有内容），再让我打开 Obsidian。
5. 告诉我怎么打开：左侧工具栏 ✨ 图标，或命令面板「打开 Doubaodian 面板」；确认面板标题是「Doubaodian」、状态是「就绪」。
6. 完成后告诉我：装到了哪个 vault、用的是哪个版本、哪些步骤已自动完成、还有哪些需要我亲手点一下。

重要边界：不要格式化或删除我的笔记文件；不要覆盖其他插件；不要向我索要密码/验证码/令牌；只从官方仓库和它的 Release 下载。
```

---

## 给 AI 的执行参考

### 基本信息

- 显示名：**Doubaodian**（Doubao + Obsidian 合词）；仓库名 `obsidian-doubao-code`，插件 id：`doubao-code`，版本 `0.4.0`（以最新 Release 的 `manifest.json` 为准）。
- 这是第三方连接器，把本机豆包 CLI 通过 ACP 接入 Obsidian；仓库名和插件 id 为兼容已有安装而保留。
- 最低 Obsidian 版本：`1.5.0`；仅支持桌面版（`isDesktopOnly: true`）。
- Release 资产固定为三个文件：`main.js`、`manifest.json`、`styles.css`。
- 固定下载地址（始终指向最新 Release）：

  ```text
  https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest/download/main.js
  https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest/download/manifest.json
  https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest/download/styles.css
  ```

- 也可以先请求 GitHub API 拿到最新 tag 和资产地址：

  ```text
  https://api.github.com/repos/xunyuezhang931-hub/obsidian-doubao-code/releases/latest
  ```

### 1. 找到 vault

- macOS 的 Obsidian 全局配置：`~/Library/Application Support/obsidian/obsidian.json`，其中 `vaults` 里的 `path` 就是各 vault 路径（可能经过 URL 编码，需要解码）。
- 如果无法判断用哪个 vault，列出候选让用户选一个；不要猜。
- 插件目录：`<vault>/.obsidian/plugins/doubao-code/`。
- 常见 iCloud 路径：`~/Library/Mobile Documents/iCloud~md~obsidian/Documents/<Vault 名称>`。

### 2. 检查豆包 CLI

```bash
which doubao || true
doubao --version || true
doubao auth status --verify || true
```

- 安装命令：`npm install -g @bytedance/doubao-cli`（需要 Node.js/npm）。
- 插件能自动探测：`~/.npm-global/bin/doubao`、`/opt/homebrew/bin/doubao`、`/usr/local/bin/doubao`、`~/.local/bin/doubao`、`~/bin/doubao`。
- 如果 CLI 在非标准位置，安装完成后提醒用户在 Obsidian 设置 → Doubaodian → 「豆包 CLI 路径」里填入 `which doubao` 的结果。
- `doubao login` 需要用户本人在终端或浏览器完成；AI 不应代替用户登录或索要凭据。

### 3. 安装插件文件

```bash
VAULT="<用户的 vault 绝对路径>"
PLUGIN_DIR="$VAULT/.obsidian/plugins/doubao-code"
mkdir -p "$PLUGIN_DIR"
cd "$PLUGIN_DIR"
for f in main.js manifest.json styles.css; do
  curl -fL --retry 2 -o "$f" "https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest/download/$f"
done
ls -l main.js manifest.json styles.css
```

- 不要动 `data.json`（用户设置）和同目录的其他插件。
- 如果 `curl` 被网络拦截，浏览器能打开 Release 页面的话，把 Release 链接给用户手动下载，再把三个文件放进同一目录。
- 校验：`manifest.json` 的 `"id"` 必须是 `"doubao-code"`，`"isDesktopOnly"` 为 `true`。

### 4. 启用插件

优先级从高到低：

1. 如果 Obsidian 正在运行且有命令面板：让用户在「设置 → 第三方插件」里启用 **Doubaodian**（插件 id 为 `doubao-code`，或关闭安全模式后启用）。
2. 如果 Obsidian 正在运行但没有界面操作条件：不要热改 `community-plugins.json` 碰运气；提示用户重启 Obsidian 后启用。
3. 如果 Obsidian 未运行：
   - 先备份 `<vault>/.obsidian/community-plugins.json`。
   - 读取该 JSON 数组（不存在就当 `[]`），如果其中没有 `"doubao-code"` 就追加，写回合法 JSON。
   - 提醒用户重新打开 Obsidian；如果设置里「安全模式」开着，还需要在第三方插件设置里关闭安全模式。

### 5. 验证

- 让用户点左侧工具栏 ✨ 图标，或命令面板执行「打开 Doubaodian 面板」。
- 成功标志：右侧出现标题为「Doubaodian」的面板；顶部状态显示「就绪」；标题栏下方有对话标签栏和 `+` 按钮；有输入框、模型下拉框（旁边可能带推理强度下拉框，取决于当前模型是否支持）和发送按钮。
- v0.4.0 新增能力也属于验收项：点击 `+` 新开多个标签可同时运行（其他标签在思考时仍可切换、发送，标签上有蓝点表示运行中）；在任意 Markdown 笔记里用鼠标选中一段文字，会弹出 Doubaodian 专属小工具条（「引用 / 解释 / 出题」），点「引用」后右侧输入框上方出现带来源笔记名的引用卡片与「解释 / 出题 / 总结」按钮。
- 可以发一句「只回复两个字：你好」做快速验证。思考型模型（尤其推理强度 xhigh）可能会先静默二十多秒再开始输出，请耐心等待，不要因为十几秒没动静就判断卡死；回合结束会由 CLI 的响应正常触发，插件已不再在几秒后自动取消。
- 如果提示「未找到 CLI」：检查 `which doubao` 并在插件设置里填写路径。
- 如果无法连接：确认 `doubao --version`、`doubao auth status --verify` 正常，再重启 Obsidian。

### 安全边界

- 只从 `xunyuezhang931-hub/obsidian-doubao-code` 仓库及其 GitHub Release 下载，不使用第三方镜像。
- 不向用户索要豆包账号、密码、验证码或任何令牌。
- 不删除或改写用户的笔记；不清理其他插件目录；修改 `community-plugins.json` 前先备份。
- 插件会把粘贴的截图保存在 `<vault>/.doubao-code/attachments/`，这是正常行为。
- 插件会把已打开的对话标签页、每个标签关联的笔记路径、未发送草稿和未发送的引用文本保存在插件目录的 `data.json` 里；如果 AI 需要读写该文件，先备份，不要清空用户已有设置。
- 豆包 CLI 的每个会话会出现在豆包 App 对话列表里，CLI 目前无法关闭此行为；App 老对话只能只读查看，不能通过 ACP 续聊。