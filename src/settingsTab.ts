import { App, PluginSettingTab, Setting } from "obsidian";
import type DoubaoCodePlugin from "./main";
import { resolveDoubaoPath } from "./cli";
import * as fs from "fs";

export class DoubaoSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: DoubaoCodePlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("doubao-settings");

    containerEl.createEl("h2", { text: "Obsidian 连接器设置" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "第三方连接器：通过 ACP 协议把本机的豆包 CLI 接入 Obsidian。使用前请在终端执行一次 `doubao login`。",
    });

    new Setting(containerEl)
      .setName("豆包 CLI 路径")
      .setDesc("留空则自动探测（~/.npm-global/bin/doubao、/opt/homebrew/bin/doubao、/usr/local/bin/doubao）。")
      .addText((text) =>
        text
          .setPlaceholder("自动探测")
          .setValue(this.plugin.settings.cliPath)
          .onChange(async (value) => {
            this.plugin.settings.cliPath = value.trim();
            await this.plugin.saveSettings();
            this.display();
          })
      );

    const resolved = resolveDoubaoPath(this.plugin.settings.cliPath);
    let exists = false;
    try {
      exists = fs.existsSync(resolved);
    } catch {
      exists = false;
    }
    const status = containerEl.createDiv({ cls: "doubao-settings-status" });
    status.setText(`${exists ? "✓ 已找到 CLI" : "✗ 未找到 CLI"}：${resolved}`);

    new Setting(containerEl)
      .setName("打开面板时")
      .setDesc("默认恢复上次打开的对话标签页；也可以每次额外新开一个对话标签页（已打开的标签页会保留）。")
      .addDropdown((dd) =>
        dd
          .addOption("last", "恢复上次的标签页")
          .addOption("new", "额外新开一个对话")
          .setValue(this.plugin.settings.startupBehavior)
          .onChange(async (value) => {
            this.plugin.settings.startupBehavior = value === "new" ? "new" : "last";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认模型")
      .setDesc("留空使用账号默认模型。可用值以豆包 CLI `model list` 为准。")
      .addText((text) =>
        text
          .setPlaceholder("留空 = 默认")
          .setValue(this.plugin.settings.defaultModel)
          .onChange(async (value) => {
            this.plugin.settings.defaultModel = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认推理强度")
      .setDesc("新对话默认使用的思考/推理强度（以所选模型实际支持的档位为准）。")
      .addDropdown((dd) =>
        dd
          .addOption("", "跟随模型默认")
          .addOption("low", "低")
          .addOption("medium", "中")
          .addOption("high", "高")
          .addOption("xhigh", "超高")
          .addOption("max", "最大")
          .setValue(this.plugin.settings.defaultEffort)
          .onChange(async (value) => {
            this.plugin.settings.defaultEffort = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认权限模式")
      .setDesc("AI 执行工具调用时的确认策略。")
      .addDropdown((dd) =>
        dd
          .addOption("", "跟随 CLI 默认")
          .addOption("default", "总是询问")
          .addOption("auto", "风险时询问")
          .addOption("plan", "仅规划")
          .addOption("bypass_permissions", "全部允许（谨慎）")
          .setValue(this.plugin.settings.defaultMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultMode = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("额外启动参数")
      .setDesc("追加在 `doubao acp serve` 之后，一般留空。")
      .addText((text) =>
        text
          .setPlaceholder("例如：--model xxx")
          .setValue(this.plugin.settings.extraArgs)
          .onChange(async (value) => {
            this.plugin.settings.extraArgs = value;
            await this.plugin.saveSettings();
          })
      );
  }
}