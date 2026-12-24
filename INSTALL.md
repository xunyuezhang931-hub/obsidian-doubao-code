# Doubaodian 安装指南（用户版）

**Doubaodian（Doubao + Obsidian，豆包 × Obsidian 连接器）** 是一个 Obsidian 插件：它把豆包 CLI 接进 Obsidian 侧栏，让 AI 在你的 vault（笔记库）里读文件、改笔记、执行任务。界面和 Claudian 一样克制干净，配色是豆包蓝白；名字也是仿 Claudian（Claude + Obsidian）的合词方式取的。

> 仓库名 `obsidian-doubao-code` 和插件 ID `doubao-code` 为兼容已有安装而保留；在 Obsidian 第三方插件列表和设置里显示的名字是 **Doubaodian**。

- 仓库：<https://github.com/xunyuezhang931-hub/obsidian-doubao-code>
- 最新版：<https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest>

---

## 你需要什么

1. **桌面版 Obsidian**（1.5.0 及以上；开发与测试用的是 1.15.1）。不支持手机版。
2. 一个 Obsidian **vault**（笔记库）。
3. **豆包 CLI**，并且已经登录（只需登录一次）。
4. 能访问 GitHub 下载 Release 文件。

---

## 第一步：安装并登录豆包 CLI

在终端里执行：

```bash
npm install -g @bytedance/doubao-cli
doubao --version
doubao login
```

`doubao login` 会给出登录链接或二维码，按提示用豆包账号完成登录。登录后可以验证：

```bash
doubao auth status --verify
```

> 如果提示 `doubao: command not found`，通常是因为 npm 全局目录不在 PATH 里。插件会自动探测这些常见位置：`~/.npm-global/bin/doubao`、`/opt/homebrew/bin/doubao`、`/usr/local/bin/doubao`、`~/.local/bin/doubao`。也可以稍后在插件设置里手动填路径（终端里 `which doubao` 查看完整路径）。

---

## 第二步：安装插件（二选一）

### 方式 A：BRAT（推荐，之后可自动更新）

1. 打开 Obsidian → 设置 → 第三方插件 → 社区插件市场，搜索 **BRAT** 并安装、启用。
2. 在 BRAT 的设置里点 **Add Beta plugin**（或命令面板执行 `BRAT: Add a beta plugin for testing`）。
3. 填入仓库：`xunyuezhang931-hub/obsidian-doubao-code`，点 Add Plugin。
4. 回到 Obsidian → 设置 → 第三方插件，启用 **Doubaodian**。

BRAT 会自动从最新 Release 下载 `main.js`、`manifest.json`、`styles.css`；以后有新版 Release 时可以直接更新。

### 方式 B：手动安装

1. 打开 [最新 Release](https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest)，下载这三个文件：
   - `main.js`
   - `manifest.json`
   - `styles.css`
2. 在你的 vault 里找到或新建目录：

   ```
   <你的 Vault>/.obsidian/plugins/doubao-code/
   ```

   macOS 上 iCloud 同步的 vault 通常在：

   ```
   ~/Library/Mobile Documents/iCloud~md~obsidian/Documents/<Vault 名称>/
   ```

3. 把三个文件放进 `.obsidian/plugins/doubao-code/`，确保和该目录下的 `data.json`（如果已有）平级。
4. 打开或重启 Obsidian → 设置 → 第三方插件（关闭安全模式/启用社区插件）→ 启用 **Doubaodian**。

也可以直接在终端里下载（把 `VAULT` 换成你的 vault 路径）：

```bash
VAULT="$HOME/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian Vault"
mkdir -p "$VAULT/.obsidian/plugins/doubao-code"
cd "$VAULT/.obsidian/plugins/doubao-code"
curl -fLO https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest/download/main.js
curl -fLO https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest/download/manifest.json
curl -fLO https://github.com/xunyuezhang931-hub/obsidian-doubao-code/releases/latest/download/styles.css
```

> 如果 GitHub 直连下载很慢或失败，用浏览器打开 Release 页面手动下载这三个文件，效果一样。

---

## 第三步：打开并使用

1. 点击 Obsidian 左侧工具栏的 **✨（星形）图标**，或在命令面板（⌘P / Ctrl+P）里搜索并执行 **「打开 Doubaodian 面板」**。
2. 面板默认打开在右侧边栏。看到标题「Doubaodian」、状态为「就绪」、输入框和发送按钮正常，就可以开始对话了。
3. 常用入口：
   - **对话标签栏**（标题栏下方）：像浏览器标签页一样管理多个对话。
     - 点 `+`（或右上角的新建图标）：新开一个对话标签页；如果当前标签还是空白对话，则只是聚焦输入框，不会重复新建。
     - 点某个标签：切换到那个对话，同时把 Obsidian 切回它上次使用的笔记。
     - 点标签上的 `×`（或鼠标中键）：关闭该标签页；关闭当前标签会自动切到相邻标签，全关完会自动新开一个。关闭标签不会删除对话，之后可在历史抽屉里重新打开。
     - 每个标签会记住自己的 Obsidian 笔记和未发送的草稿；重开面板或重载插件后标签页自动恢复。
     - **多个对话可以同时干活**：每个标签独立运行，一个标签正在「正在思考…」时，直接切到别的标签问问题或点 `+` 新开对话即可；后台标签完成时会弹出提示，标签上出现蓝点表示仍在回复中。
   - **划词工具条**：在笔记中用鼠标选中一段文字，上方会弹出 Doubaodian 的小工具条（莫比乌斯环图标 +「引用 / 解释 / 出题」）：
     - 点 **引用**：选中的文字会以引用卡片显示在右侧对话输入框上方（标注来源笔记），你可以继续补充问题后点发送；也可以直接点卡片里的「解释 / 出题 / 总结」。
     - 点 **解释** 或 **出题**：直接把选中内容和对应提示词发给 AI——「解释」会讲清含义、关键概念和上下逻辑，「出题」先出几道相关题目、不直接给答案。
     - 引用卡片右上角点 `×` 可以取消引用；按 `Esc` 或点击别处可收起浮动工具条。
   - 左上角 **☰**：打开历史抽屉。
     - **Obsidian 对话**：本插件创建过的 ACP 会话，点击即可在新标签页打开（已在标签页中打开的直接切过去），可回放并继续聊；鼠标悬停会出现铅笔（重命名）和垃圾桶（删除）按钮，删除前会弹窗确认。
     - **App 历史**：读取你豆包账号的全部历史对话（只读、可搜索）。
   - 顶部下拉框：切换模型（Auto、豆包 2.2 Turbo、DeepSeek、Kimi、Qwen、GLM 等，以账号实际可用为准）。
   - 模型旁边的下拉框：选择当前模型支持的**推理强度**（如低 / 中 / 高 / 超高 / 最大）；不支持的模型会自动隐藏这一栏。
   - 右侧下拉框：切换权限模式（总是询问 / 风险时询问 / 仅规划 / 全部允许）。
   - 输入框：直接输入问题；粘贴截图会自动保存到 `.doubao-code/attachments/` 并把路径发给 AI。
   - AI 要改文件或跑命令时，会弹出中文确认框：「允许本次 / 拒绝 / 取消」。

### 插件设置

Obsidian → 设置 → 第三方插件 → Doubaodian：

- **豆包 CLI 路径**：留空自动探测，也可以手动指定。
- **打开面板时**：`恢复上次的标签页`（默认）或 `额外新开一个对话`。已打开的标签页及其关联笔记总会保留。
- **默认模型**：留空使用账号默认模型。
- **默认推理强度**：跟随模型默认，或固定为低 / 中 / 高 / 超高 / 最大（新对话生效，部分模型支持的档位较少）。
- **默认权限模式**：跟随 CLI 默认，或固定为某种模式。
- **额外启动参数**：一般留空。

---

## 常见问题

**提示「未找到 CLI」或一直连不上？**
先在终端确认 `doubao --version` 能运行；把 `which doubao` 的路径填到插件设置的「豆包 CLI 路径」里，然后重载插件或重启 Obsidian。

**提示未登录 / 认证失败？**
在终端执行 `doubao login`，再运行 `doubao auth status --verify` 确认；完成后重试。

**切换标签时笔记为什么会自己切走？**
这是多标签页的联动功能：每个对话标签会记住自己上次使用的笔记，切回该标签时 Obsidian 会自动切到那篇笔记。如果想换这个标签对应的笔记，直接在 Obsidian 里打开另一篇笔记即可，记录会更新。

**标签页和草稿关了面板还会保留吗？**
会。已打开的标签页、每个标签关联的笔记路径和未发送的草稿会保存在插件的 `data.json` 里；重开面板、重载插件或重启 Obsidian 后自动恢复。

**多个对话能同时工作吗？**
可以。v0.4.0 起每个标签页独立运行：一个对话在思考或跑工具时，可以切到其他标签继续提问或新开对话；后台对话完成会弹出提示。豆包 CLI 的同一个进程支持多个会话并发，插件按 `sessionId` 把输出分回各自的标签。

**为什么以前回复做到一半就停了？现在还会吗？**
v0.3.0 及更早版本在输出静默 3.5 秒后会自动取消回合，原本是想给不返回结束标记的回合收尾，但推理模型在两步之间经常静默思考十几到二十几秒，于是正常任务被误打断。v0.3.1 已改为由 CLI 的回合结束响应正常收尾，只在连续 10 分钟完全没有更新、且没有运行中工具和权限弹窗时才兜底取消；想提前停止请点发送按钮（变成「停止」）。升级到 v0.3.1 即可。

**图片为什么不能直接作为 prompt 发给模型？**
豆包 ACP 的 `promptCapabilities` 不支持内联图片。插件会把粘贴的图片保存到 vault 的 `.doubao-code/attachments/`，再把文件路径发进对话，AI 可以用读文件工具读取。

**为什么豆包 App 里会多出对话？**
豆包 CLI 的每个会话都会出现在豆包 App 的对话列表里，CLI 目前没有关闭这个行为的开关。

**豆包 App 里的老对话能接着聊吗？**
不能。App 旧对话（数字 ID）不支持 ACP `session/load` 续聊；历史抽屉里它们只读可看。本插件创建的「Obsidian 对话」可以回放并继续聊。

**为什么模型栏没有「上下文长度」？**
豆包 CLI 的 ACP 接口目前没有把模型的上下文窗口长度暴露给插件，所以只能显示模型和支持的推理强度，无法显示或设置上下文上限。

**为什么没有置顶和项目分组？**
豆包 CLI 不提供这类能力，需要插件额外维护本地分组数据；目前暂未包含，已在后续更新计划中。

**想更新插件？**
- 用 BRAT 安装：在 BRAT 里更新，或等它自动检测新 Release。
- 手动安装：重新下载最新 Release 的三个文件覆盖旧文件，然后重启 Obsidian / 重载插件。

**卸载：**
在 Obsidian 设置里禁用并删除插件，或删除 `<Vault>/.obsidian/plugins/doubao-code/` 目录。如果不再需要豆包 CLI，可执行 `npm uninstall -g @bytedance/doubao-cli`。

---

## 许可证

MIT。欢迎在仓库提 Issue 反馈问题。