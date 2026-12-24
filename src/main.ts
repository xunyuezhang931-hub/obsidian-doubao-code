import { Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, DoubaoCodeSettings } from "./settings";
import { SelectionToolbar } from "./selectionToolbar";
import { DoubaoSettingTab } from "./settingsTab";
import { DoubaoView, VIEW_TYPE_DOUBAO } from "./view";
import type { QuotePayload, QuoteQuickAction } from "./view";

export default class DoubaoCodePlugin extends Plugin {
  settings: DoubaoCodeSettings = { ...DEFAULT_SETTINGS };
  private selectionToolbar: SelectionToolbar | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_DOUBAO, (leaf: WorkspaceLeaf) => new DoubaoView(leaf, this));

    this.addRibbonIcon("sparkles", "打开 Doubaodian", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open-doubao-code",
      name: "打开 Doubaodian 面板",
      callback: () => {
        void this.activateView();
      },
    });

    this.selectionToolbar = new SelectionToolbar(this);
    this.selectionToolbar.register();

    this.addSettingTab(new DoubaoSettingTab(this.app, this));
  }

  onunload(): void {
    this.selectionToolbar?.destroy();
    this.selectionToolbar = null;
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

  /**
   * Entry point for the floating selection toolbar: reveal the panel, then
   * quote the selected text or run a quick action (explain / quiz) on it.
   */
  async handleSelectionAction(
    action: "quote" | QuoteQuickAction,
    payload: QuotePayload
  ): Promise<void> {
    try {
      await this.activateView();
      const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_DOUBAO)[0];
      const view = leaf?.view as DoubaoView | undefined;
      if (!view) return;
      if (action === "quote") {
        await view.addQuote(payload);
      } else {
        await view.applyQuoteAction(action, payload);
      }
    } catch (err) {
      new Notice(`操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) ?? {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}