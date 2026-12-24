import { Plugin, WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, DoubaoCodeSettings } from "./settings";
import { DoubaoSettingTab } from "./settingsTab";
import { DoubaoView, VIEW_TYPE_DOUBAO } from "./view";

export default class DoubaoCodePlugin extends Plugin {
  settings: DoubaoCodeSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_DOUBAO, (leaf: WorkspaceLeaf) => new DoubaoView(leaf, this));

    this.addRibbonIcon("sparkles", "打开 Obsidian 连接器", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open-doubao-code",
      name: "打开 Obsidian 连接器面板",
      callback: () => {
        void this.activateView();
      },
    });

    this.addSettingTab(new DoubaoSettingTab(this.app, this));
  }

  onunload(): void {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_DOUBAO);
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_DOUBAO);
    if (existing.length) {
      await workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE_DOUBAO, active: true });
    await workspace.revealLeaf(leaf);
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) ?? {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}