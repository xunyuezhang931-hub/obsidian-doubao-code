import {
  App,
  FileSystemAdapter,
  ItemView,
  MarkdownRenderer,
  Modal,
  Notice,
  setIcon,
  WorkspaceLeaf,
} from "obsidian";
import { AcpClient } from "./acp";
import { buildEnv, parseExtraArgs, resolveDoubaoPath } from "./cli";
import type DoubaoCodePlugin from "./main";
import { effortLabel, modeLabel } from "./settings";
import {
  AppSession,
  AppTranscriptTurn,
  deleteSession,
  exportAppSession,
  listAppSessions,
  renameSession,
} from "./apphistory";

export const VIEW_TYPE_DOUBAO = "doubao-code-view";

interface UiTool {
  id: string;
  title: string;
  kind: string;
  status: string;
  locations: string[];
  text: string;
}

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  thoughts: string;
  tools: UiTool[];
  done: boolean;
  error?: string;
}

interface AcpSessionInfo {
  sessionId: string;
  title?: string;
  updatedAt?: string;
  cwd?: string;
}

interface ModelOption {
  value: string;
  name: string;
}

interface ModeOption {
  id: string;
  name?: string;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function fmtDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function basename(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function extractToolText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const c of content as any[]) {
    if (!c) continue;
    if (c.type === "content") {
      const inner = c.content;
      if (inner?.type === "text" && typeof inner.text === "string") {
        parts.push(inner.text);
      }
    } else if (c.type === "diff") {
      parts.push(`已修改 ${c.path ?? ""}`.trim());
    } else if (c.type === "terminal") {
      parts.push(`终端 ${c.terminalId ?? ""}`.trim());
    }
  }
  return parts.join("\n");
}

const PERMISSION_LABELS: Record<string, string> = {
  allow_once: "允许本次",
  allow_always: "总是允许",
  reject_once: "拒绝",
  reject_always: "总是拒绝",
};

class PermissionModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly toolTitle: string,
    private readonly detail: string,
    private readonly options: { optionId: string; name?: string; kind?: string }[],
    private readonly onDecide: (optionId: string | null) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("doubao-permission-modal");
    contentEl.createEl("div", { cls: "doubao-permission-eyebrow", text: "豆包请求权限" });
    contentEl.createEl("h3", { cls: "doubao-permission-title", text: this.toolTitle || "工具调用" });
    if (this.detail) {
      const pre = contentEl.createEl("pre", { cls: "doubao-permission-detail" });
      pre.setText(this.detail);
    }
    const actions = contentEl.createDiv({ cls: "doubao-permission-actions" });
    for (const opt of this.options) {
      const kind = opt.kind ?? "";
      const btn = actions.createEl("button", {
        text: PERMISSION_LABELS[kind] ?? opt.name ?? opt.optionId,
      });
      if (kind.startsWith("reject")) btn.addClass("is-danger");
      else if (kind === "allow_always") btn.addClass("is-secondary");
      else btn.addClass("is-primary");
      btn.onclick = () => this.finish(opt.optionId);
    }
    const cancel = actions.createEl("button", { text: "取消", cls: "doubao-btn-plain" });
    cancel.onclick = () => this.finish(null);
  }

  private finish(optionId: string | null): void {
    if (this.settled) return;
    this.settled = true;
    this.onDecide(optionId);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) {
      this.settled = true;
      this.onDecide(null);
    }
  }
}

class TranscriptModal extends Modal {
  constructor(
    app: App,
    private readonly session: AppSession,
    private readonly turns: AppTranscriptTurn[]
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("doubao-transcript-modal");
    contentEl.createEl("div", { cls: "doubao-transcript-eyebrow", text: "豆包 App 历史对话 · 只读" });
    contentEl.createEl("h3", { cls: "doubao-transcript-title", text: this.session.title || "未命名对话" });
    contentEl.createEl("div", {
      cls: "doubao-transcript-meta",
      text: this.session.updated_at ? new Date(this.session.updated_at).toLocaleString("zh-CN") : "",
    });
    const body = contentEl.createDiv({ cls: "doubao-transcript-body" });
    if (!this.turns.length) {
      body.createEl("div", { cls: "doubao-transcript-empty", text: "这个对话没有可显示的内容。" });
      return;
    }
    for (const turn of this.turns) {
      if (turn.query) body.createEl("div", { cls: "doubao-transcript-q", text: turn.query });
      if (turn.response) body.createEl("div", { cls: "doubao-transcript-a", text: turn.response });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class RenameSessionModal extends Modal {
  private settled = false;
  private inputEl!: HTMLInputElement;

  constructor(
    app: App,
    private readonly initialTitle: string,
    private readonly onSave: (title: string | null) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("doubao-permission-modal");
    contentEl.createEl("div", { cls: "doubao-permission-eyebrow", text: "重命名对话" });
    contentEl.createEl("h3", { cls: "doubao-permission-title", text: "输入新的对话名称" });
    this.inputEl = contentEl.createEl("input", {
      cls: "doubao-modal-input",
      attr: { type: "text", placeholder: "对话名称" },
    });
    this.inputEl.value = this.initialTitle || "";
    const actions = contentEl.createDiv({ cls: "doubao-permission-actions" });
    const cancel = actions.createEl("button", { text: "取消", cls: "doubao-btn-plain" });
    cancel.onclick = () => this.finish(null);
    const save = actions.createEl("button", { text: "保存", cls: "is-primary" });
    save.onclick = () => this.finish(this.inputEl.value.trim() || null);
    this.inputEl.addEventListener("keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Enter" && !evt.isComposing) {
        evt.preventDefault();
        this.finish(this.inputEl.value.trim() || null);
      }
    });
    window.setTimeout(() => {
      this.inputEl.focus();
      this.inputEl.select();
    }, 0);
  }

  private finish(title: string | null): void {
    if (this.settled) return;
    this.settled = true;
    this.onSave(title);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) {
      this.settled = true;
      this.onSave(null);
    }
  }
}

class DeleteSessionModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly sessionTitle: string,
    private readonly onConfirm: (ok: boolean) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("doubao-permission-modal");
    contentEl.createEl("div", { cls: "doubao-permission-eyebrow", text: "删除对话" });
    contentEl.createEl("h3", { cls: "doubao-permission-title", text: "确定删除这个对话？" });
    const detail = contentEl.createDiv({ cls: "doubao-permission-detail" });
    detail.setText(
      `「${this.sessionTitle || "未命名对话"}」将被永久删除，聊天记录无法恢复。`
    );
    const actions = contentEl.createDiv({ cls: "doubao-permission-actions" });
    const cancel = actions.createEl("button", { text: "取消", cls: "doubao-btn-plain" });
    cancel.onclick = () => this.finish(false);
    const del = actions.createEl("button", { text: "删除", cls: "is-danger-solid" });
    del.onclick = () => this.finish(true);
    window.setTimeout(() => del.focus(), 0);
  }

  private finish(ok: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.onConfirm(ok);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) {
      this.settled = true;
      this.onConfirm(false);
    }
  }
}

export class DoubaoView extends ItemView {
  private client: AcpClient | null = null;
  private sessionId: string | null = null;
  private messages: UiMessage[] = [];
  private currentAssistant: UiMessage | null = null;
  private replaying = false;
  private busy = false;
  private initializing = false;
  private closing = false;

  private rootEl!: HTMLElement;
  private messagesEl!: HTMLElement;
  private textareaEl!: HTMLTextAreaElement;
  private sendBtn!: HTMLButtonElement;
  private statusEl!: HTMLElement;
  private modelSelect!: HTMLSelectElement;
  private effortSelect!: HTMLSelectElement;
  private modeSelect!: HTMLSelectElement;
  private modelWrap!: HTMLElement;
  private effortWrap!: HTMLElement;
  private modeWrap!: HTMLElement;
  private drawerEl!: HTMLElement;
  private backdropEl!: HTMLElement;
  private drawerBodyEl!: HTMLElement;
  private drawerSearchEl!: HTMLInputElement;
  private tabAcp!: HTMLButtonElement;
  private tabApp!: HTMLButtonElement;

  private drawerOpen = false;
  private drawerTab: "acp" | "app" = "acp";
  private acpSessions: AcpSessionInfo[] = [];
  private appSessionsCache: AppSession[] | null = null;

  private configOptions: any[] = [];
  private modeOptions: ModeOption[] = [];
  private currentModeId = "";

  private renderScheduled = false;
  private idleTimer: number | null = null;
  private permissionOpen = false;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: DoubaoCodePlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_DOUBAO;
  }

  getDisplayText(): string {
    return "豆包";
  }

  getIcon(): string {
    return "sparkles";
  }

  private get settings() {
    return this.plugin.settings;
  }

  private getVaultPath(): string {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      return adapter.getBasePath();
    }
    return "";
  }

  async onOpen(): Promise<void> {
    this.closing = false;
    this.messages = [];
    this.sessionId = null;
    this.currentAssistant = null;
    this.busy = false;
    this.initializing = false;
    this.contentEl.empty();
    this.contentEl.addClass("doubao-code-view");
    this.buildUI();
    this.renderNow();
    void this.initSession();
  }

  async onClose(): Promise<void> {
    this.closing = true;
    this.clearIdleTimer();
    this.client?.dispose();
    this.client = null;
    this.contentEl.empty();
  }

  // ---------------------------------------------------------------- UI build

  private buildUI(): void {
    this.rootEl = this.contentEl.createDiv({ cls: "doubao-root" });

    // Top bar
    const topbar = this.rootEl.createDiv({ cls: "doubao-topbar" });
    const menuBtn = topbar.createEl("button", {
      cls: "doubao-icon-btn",
      attr: { "aria-label": "历史对话" },
    });
    setIcon(menuBtn, "menu");
    menuBtn.onclick = () => void this.toggleDrawer();

    const brand = topbar.createDiv({ cls: "doubao-brand" });
    brand.createSpan({ cls: "doubao-brand-logo", attr: { "aria-label": "豆包" } });
    brand.createSpan({ cls: "doubao-title", text: "豆包" });
    topbar.createDiv({ cls: "doubao-topbar-spacer" });

    const newBtnTop = topbar.createEl("button", {
      cls: "doubao-icon-btn",
      attr: { "aria-label": "新对话" },
    });
    setIcon(newBtnTop, "square-pen");
    newBtnTop.onclick = () => void this.startNewConversation();

    // Drawer
    this.backdropEl = this.rootEl.createDiv({ cls: "doubao-drawer-backdrop" });
    this.backdropEl.onclick = () => void this.toggleDrawer(false);
    this.drawerEl = this.rootEl.createDiv({ cls: "doubao-drawer" });

    const drawerHead = this.drawerEl.createDiv({ cls: "doubao-drawer-head" });
    const newBtn = drawerHead.createEl("button", { cls: "doubao-new-btn" });
    setIcon(newBtn.createSpan({ cls: "doubao-new-btn-icon" }), "plus");
    newBtn.createSpan({ text: "新对话" });
    newBtn.onclick = () => void this.startNewConversation();

    const tabs = this.drawerEl.createDiv({ cls: "doubao-drawer-tabs" });
    this.tabAcp = tabs.createEl("button", { cls: "doubao-tab is-active", text: "Obsidian 对话" });
    this.tabApp = tabs.createEl("button", { cls: "doubao-tab", text: "豆包 App" });
    this.tabAcp.onclick = () => {
      this.drawerTab = "acp";
      this.updateDrawerTabs();
      void this.refreshDrawer();
    };
    this.tabApp.onclick = () => {
      this.drawerTab = "app";
      this.updateDrawerTabs();
      void this.refreshDrawer();
    };

    this.drawerSearchEl = this.drawerEl.createEl("input", {
      cls: "doubao-drawer-search",
      attr: { type: "search", placeholder: "搜索对话…" },
    });
    this.drawerSearchEl.addEventListener("input", () => this.renderDrawerList());

    this.drawerBodyEl = this.drawerEl.createDiv({ cls: "doubao-drawer-body" });

    // Messages
    this.messagesEl = this.rootEl.createDiv({ cls: "doubao-messages" });

    // Composer area
    const footer = this.rootEl.createDiv({ cls: "doubao-footer" });

    const controls = footer.createDiv({ cls: "doubao-controls" });
    this.modelWrap = controls.createDiv({ cls: "doubao-select-wrap" });
    const modelIcon = this.modelWrap.createSpan({ cls: "doubao-select-icon" });
    setIcon(modelIcon, "cpu");
    this.modelSelect = this.modelWrap.createEl("select", {
      cls: "doubao-select",
      attr: { "aria-label": "模型" },
    });
    this.modelSelect.disabled = true;
    this.modelSelect.onchange = () => void this.onModelChange();

    this.effortWrap = controls.createDiv({ cls: "doubao-select-wrap is-hidden" });
    const effortIcon = this.effortWrap.createSpan({ cls: "doubao-select-icon" });
    setIcon(effortIcon, "sliders-horizontal");
    this.effortSelect = this.effortWrap.createEl("select", {
      cls: "doubao-select",
      attr: { "aria-label": "推理强度", title: "推理强度" },
    });
    this.effortSelect.disabled = true;
    this.effortSelect.onchange = () => void this.onEffortChange();

    this.modeWrap = controls.createDiv({ cls: "doubao-select-wrap" });
    const modeIcon = this.modeWrap.createSpan({ cls: "doubao-select-icon" });
    setIcon(modeIcon, "shield");
    this.modeSelect = this.modeWrap.createEl("select", {
      cls: "doubao-select",
      attr: { "aria-label": "权限模式" },
    });
    this.modeSelect.onchange = () => void this.onModeChange();

    const composer = footer.createDiv({ cls: "doubao-composer" });
    this.textareaEl = composer.createEl("textarea", {
      cls: "doubao-input",
      attr: {
        placeholder: "给豆包发消息…  Enter 发送，Shift+Enter 换行",
        rows: "2",
      },
    });
    this.textareaEl.addEventListener("keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Enter" && !evt.shiftKey && !evt.isComposing) {
        evt.preventDefault();
        void this.onSend();
      }
    });
    this.textareaEl.addEventListener("paste", (evt: ClipboardEvent) => {
      void this.handlePaste(evt);
    });
    this.sendBtn = composer.createEl("button", { cls: "doubao-send-btn", text: "发送" });
    this.sendBtn.onclick = () => void this.onSend();

    this.statusEl = footer.createDiv({ cls: "doubao-status", text: "正在连接豆包 CLI…" });
  }

  // -------------------------------------------------------------- Session API

  private async ensureStarted(): Promise<AcpClient> {
    if (this.client?.isRunning) return this.client;
    const cli = resolveDoubaoPath(this.settings.cliPath);
    const env = buildEnv(cli);
    const cwd = this.getVaultPath();
    const args = ["acp", "serve", ...parseExtraArgs(this.settings.extraArgs)];
    const client = new AcpClient(
      {
        command: cli,
        args,
        cwd,
        env,
        clientInfo: { name: "doubao-code-obsidian", version: this.plugin.manifest.version },
      },
      {
        onNotification: (method, params) => this.handleNotification(method, params),
        onRequest: (method, params) => this.handleAgentRequest(method, params),
        onStderr: (text) => {
          if (text.trim()) console.debug("[doubao-code]", text.trim());
        },
        onExit: (code) => {
          if (!this.closing) {
            this.busy = false;
            this.updateSendButton();
            this.setStatus(`豆包 CLI 已退出（${code ?? "?"}）`, true);
          }
        },
      }
    );
    this.client = client;
    try {
      await client.start();
      return client;
    } catch (err) {
      client.dispose();
      this.client = null;
      throw err;
    }
  }

  private async initSession(): Promise<void> {
    if (this.initializing) return;
    this.initializing = true;
    try {
      await this.ensureStarted();
      if (this.settings.startupBehavior === "last" && this.settings.lastSessionId) {
        try {
          await this.loadSessionById(this.settings.lastSessionId);
          return;
        } catch (err) {
          console.warn("[doubao-code] 恢复上次对话失败，改为新开对话", err);
        }
      }
      await this.createNewSession();
    } catch (err) {
      this.setStatus(`连接失败：${errorMessage(err)}`, true);
      this.showFatal(`无法连接豆包 CLI：${errorMessage(err)}`);
    } finally {
      this.initializing = false;
    }
  }

  private async createNewSession(): Promise<void> {
    const client = await this.ensureStarted();
    const res = await client.newSession(this.getVaultPath());
    this.sessionId = res.sessionId;
    this.messages = [];
    this.currentAssistant = null;
    this.applySessionState(res);
    this.settings.lastSessionId = res.sessionId;
    await this.plugin.saveSettings();
    await this.applyDefaults();
    this.setStatus("就绪");
    this.renderNow();
  }

  private async applyDefaults(): Promise<void> {
    const client = this.client;
    const sessionId = this.sessionId;
    if (!client || !sessionId) return;
    if (this.settings.defaultMode) {
      const found = this.modeOptions.some((m) => m.id === this.settings.defaultMode);
      if (found && this.currentModeId !== this.settings.defaultMode) {
        try {
          await client.setMode(sessionId, this.settings.defaultMode);
          this.currentModeId = this.settings.defaultMode;
          if (this.modeSelect) this.modeSelect.value = this.currentModeId;
        } catch (err) {
          console.warn("[doubao-code] 应用默认权限模式失败", err);
        }
      }
    }
    if (this.settings.defaultModel) {
      const modelOpt = this.configOptions.find((o) => o.id === "model");
      const found = modelOpt?.options?.some((o: ModelOption) => o.value === this.settings.defaultModel);
      if (found && modelOpt.currentValue !== this.settings.defaultModel) {
        try {
          const res = await client.setConfigOption(sessionId, "model", this.settings.defaultModel);
          if (res?.configOptions) this.ingestConfigOptions(res.configOptions);
        } catch (err) {
          console.warn("[doubao-code] 应用默认模型失败", err);
        }
      }
    }
    if (this.settings.defaultEffort) {
      const effortOpt = this.findEffortOption();
      const found = effortOpt?.options?.some((o: ModelOption) => o.value === this.settings.defaultEffort);
      if (found && effortOpt.currentValue !== this.settings.defaultEffort) {
        try {
          const res = await client.setConfigOption(
            sessionId,
            effortOpt.id || "effort",
            this.settings.defaultEffort
          );
          if (res?.configOptions) this.ingestConfigOptions(res.configOptions);
        } catch (err) {
          console.warn("[doubao-code] 应用默认推理强度失败", err);
        }
      }
    }
  }

  private async loadSessionById(id: string): Promise<void> {
    const client = await this.ensureStarted();
    this.messages = [];
    this.currentAssistant = null;
    this.replaying = true;
    this.setStatus("正在载入对话…");
    try {
      const res = await client.loadSession(id, this.getVaultPath());
      this.sessionId = id;
      this.applySessionState(res);
      this.settings.lastSessionId = id;
      await this.plugin.saveSettings();
      this.setStatus("就绪");
    } finally {
      this.replaying = false;
      for (const m of this.messages) m.done = true;
      this.renderNow();
    }
  }

  private applySessionState(res: any): void {
    if (!res) return;
    if (res.modes) {
      this.modeOptions = Array.isArray(res.modes.availableModes) ? res.modes.availableModes : [];
      this.currentModeId = res.modes.currentModeId ?? this.currentModeId;
      this.renderModeSelect();
    }
    if (Array.isArray(res.configOptions)) {
      this.ingestConfigOptions(res.configOptions);
    }
  }

  private ingestConfigOptions(configOptions: any[]): void {
    this.configOptions = configOptions;
    this.renderModelSelect();
    this.renderEffortSelect();
  }

  private findEffortOption(): any | undefined {
    return this.configOptions.find(
      (o) => o && (o.id === "effort" || o.category === "thought_level")
    );
  }

  private renderEffortSelect(): void {
    if (!this.effortSelect) return;
    const effortOpt = this.findEffortOption();
    this.effortSelect.empty();
    if (!effortOpt || !Array.isArray(effortOpt.options) || !effortOpt.options.length) {
      this.effortSelect.createEl("option", { text: "推理：默认", value: "" });
      this.effortSelect.disabled = true;
      this.effortWrap?.addClass("is-hidden");
      return;
    }
    this.effortWrap?.removeClass("is-hidden");
    this.effortSelect.disabled = false;
    for (const opt of effortOpt.options as ModelOption[]) {
      this.effortSelect.createEl("option", {
        text: `推理：${effortLabel(opt.value, opt.name)}`,
        value: opt.value,
      });
    }
    this.effortSelect.value = effortOpt.currentValue ?? effortOpt.options[0]?.value ?? "";
  }

  private renderModelSelect(): void {
    if (!this.modelSelect) return;
    const modelOpt = this.configOptions.find((o) => o && o.id === "model");
    this.modelSelect.empty();
    if (!modelOpt || !Array.isArray(modelOpt.options)) {
      this.modelSelect.createEl("option", { text: "默认模型", value: "" });
      this.modelSelect.disabled = true;
      return;
    }
    this.modelSelect.disabled = false;
    for (const opt of modelOpt.options as ModelOption[]) {
      this.modelSelect.createEl("option", { text: opt.name || opt.value, value: opt.value });
    }
    this.modelSelect.value = modelOpt.currentValue ?? "";
  }

  private renderModeSelect(): void {
    if (!this.modeSelect) return;
    this.modeSelect.empty();
    if (!this.modeOptions.length) {
      this.modeSelect.createEl("option", { text: "默认模式", value: "" });
      this.modeSelect.disabled = true;
      return;
    }
    this.modeSelect.disabled = false;
    for (const mode of this.modeOptions) {
      this.modeSelect.createEl("option", { text: modeLabel(mode.id, mode.name), value: mode.id });
    }
    this.modeSelect.value = this.currentModeId;
  }

  private async onModelChange(): Promise<void> {
    if (!this.sessionId || !this.client) return;
    const value = this.modelSelect.value;
    if (!value) return;
    try {
      const res = await this.client.setConfigOption(this.sessionId, "model", value);
      if (Array.isArray(res?.configOptions)) this.ingestConfigOptions(res.configOptions);
      const name = this.modelSelect.selectedOptions[0]?.textContent ?? value;
      new Notice(`已切换模型：${name}`);
      this.setStatus(`就绪 · ${name}`);
    } catch (err) {
      new Notice(`切换模型失败：${errorMessage(err)}`);
    }
  }

  private async onEffortChange(): Promise<void> {
    if (!this.sessionId || !this.client) return;
    const value = this.effortSelect.value;
    if (!value) return;
    try {
      const res = await this.client.setConfigOption(this.sessionId, "effort", value);
      if (Array.isArray(res?.configOptions)) this.ingestConfigOptions(res.configOptions);
      this.settings.defaultEffort = value;
      await this.plugin.saveSettings();
      new Notice(`推理强度：${effortLabel(value)}`);
    } catch (err) {
      new Notice(`切换推理强度失败：${errorMessage(err)}`);
      this.renderEffortSelect();
    }
  }

  private async onModeChange(): Promise<void> {
    if (!this.sessionId || !this.client) return;
    const value = this.modeSelect.value;
    if (!value) return;
    try {
      await this.client.setMode(this.sessionId, value);
      this.currentModeId = value;
      new Notice(`权限模式：${modeLabel(value)}`);
    } catch (err) {
      new Notice(`切换模式失败：${errorMessage(err)}`);
    }
  }

  // ---------------------------------------------------------------- Messaging

  private async onSend(): Promise<void> {
    if (this.busy) {
      if (this.sessionId && this.client) {
        this.client.cancel(this.sessionId);
        this.setStatus("正在停止…");
      }
      return;
    }
    const text = this.textareaEl.value.trim();
    if (!text) return;
    if (!this.sessionId) {
      await this.initSession();
    }
    const client = this.client;
    let sessionId = this.sessionId;
    if (!client || !sessionId) {
      new Notice("尚未连接豆包 CLI");
      return;
    }

    this.textareaEl.value = "";
    this.autoGrowTextarea();

    const userMsg: UiMessage = {
      id: "u-" + Date.now(),
      role: "user",
      text,
      thoughts: "",
      tools: [],
      done: true,
    };
    const assistantMsg: UiMessage = {
      id: "a-" + Date.now(),
      role: "assistant",
      text: "",
      thoughts: "",
      tools: [],
      done: false,
    };
    this.messages.push(userMsg, assistantMsg);
    this.currentAssistant = assistantMsg;
    this.busy = true;
    this.clearIdleTimer();
    this.updateSendButton();
    this.setStatus("豆包正在思考…");
    this.renderNow();

    try {
      const res = await client.prompt(sessionId, text);
      assistantMsg.done = true;
      if (res?.stopReason === "cancelled" && !assistantMsg.text) {
        assistantMsg.text = "（已停止）";
      }
      this.setStatus("就绪");
    } catch (err) {
      assistantMsg.done = true;
      assistantMsg.error = errorMessage(err);
      this.setStatus("出错了", true);
    } finally {
      this.busy = false;
      this.currentAssistant = null;
      this.clearIdleTimer();
      this.updateSendButton();
      this.renderNow();
    }
  }

  /**
   * 豆包 CLI 2.41.1 的 ACP 在「纯文本回合」结束时有时不会返回 session/prompt 的
   * stopReason（回合一直停在 busy）。这里在流式输出停止 3.5 秒、且没有正在运行
   * 的工具/权限弹窗时，自动发一次 session/cancel 把回合计为收尾。
   */
  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.busy || this.closing) return;
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null;
      this.maybeFinishTurn();
    }, 3500);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private maybeFinishTurn(): void {
    if (!this.busy || !this.client || !this.sessionId) return;
    if (this.permissionOpen) return;
    const msg = this.currentAssistant;
    if (msg) {
      const running = msg.tools.some(
        (t) => t.status !== "completed" && t.status !== "failed"
      );
      if (running) return;
    }
    this.client.cancel(this.sessionId);
  }

  private autoGrowTextarea(): void {
    if (!this.textareaEl) return;
    this.textareaEl.style.height = "auto";
    this.textareaEl.style.height = Math.min(this.textareaEl.scrollHeight, 180) + "px";
  }

  private updateSendButton(): void {
    if (!this.sendBtn) return;
    this.sendBtn.setText(this.busy ? "停止" : "发送");
    this.sendBtn.toggleClass("is-stop", this.busy);
  }

  private setStatus(text: string, isError = false): void {
    if (!this.statusEl) return;
    this.statusEl.setText(text);
    this.statusEl.toggleClass("is-error", isError);
  }

  private showFatal(message: string): void {
    if (!this.messagesEl) return;
    this.messagesEl.empty();
    const box = this.messagesEl.createDiv({ cls: "doubao-fatal" });
    box.createEl("div", { cls: "doubao-fatal-title", text: "无法连接豆包 CLI" });
    box.createEl("div", { cls: "doubao-fatal-body", text: message });
    const hint = box.createEl("div", {
      cls: "doubao-fatal-hint",
      text: "请确认已在终端执行 doubao login，并在设置里检查 CLI 路径。",
    });
    hint.addClass("doubao-fatal-hint");
  }

  private async handlePaste(evt: ClipboardEvent): Promise<void> {
    const items = evt.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (!file) continue;
      evt.preventDefault();
      try {
        const ext = (item.type.split("/")[1] || "png").replace("jpeg", "jpg");
        const dir = ".doubao-code/attachments";
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
        const name = `pasted-${Date.now()}.${ext}`;
        const path = `${dir}/${name}`;
        const buf = new Uint8Array(await file.arrayBuffer());
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
        await adapter.writeBinary(path, ab);
        const prefix = this.textareaEl.value ? "\n" : "";
        this.textareaEl.value += `${prefix}[图片：${path}]\n`;
        this.autoGrowTextarea();
        new Notice(`图片已保存到 ${path}`);
      } catch (err) {
        new Notice(`保存图片失败：${errorMessage(err)}`);
      }
      return;
    }
  }

  // ----------------------------------------------------------- ACP callbacks

  private handleNotification(method: string, params: any): void {
    if (method !== "session/update") return;
    const update = params?.update;
    if (!update) return;
    if (this.busy) this.armIdleTimer();
    const kind = update.sessionUpdate;

    if (kind === "user_message_chunk") {
      if (!this.replaying) return;
      const text = update.content?.type === "text" ? update.content.text ?? "" : "";
      if (!text) return;
      const id = "r-u-" + (update.messageId ?? this.messages.length);
      let msg = this.messages.find((m) => m.id === id);
      if (!msg) {
        msg = { id, role: "user", text: "", thoughts: "", tools: [], done: true };
        this.messages.push(msg);
      }
      msg.text += text;
      this.scheduleRender();
      return;
    }

    if (kind === "agent_message_chunk") {
      const text = update.content?.type === "text" ? update.content.text ?? "" : "";
      if (!text) return;
      const msg = this.getAssistantForChunk(update.messageId);
      if (!msg) return;
      msg.text += text;
      this.scheduleRender();
      return;
    }

    if (kind === "agent_thought_chunk") {
      const text = update.content?.type === "text" ? update.content.text ?? "" : "";
      if (!text) return;
      const msg = this.getAssistantForChunk(update.messageId);
      if (!msg) return;
      msg.thoughts += text;
      this.scheduleRender();
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const msg = this.replaying ? this.getLastAssistant() : this.currentAssistant;
      if (!msg) return;
      const id = update.toolCallId ?? "tool-" + Date.now();
      let tool = msg.tools.find((t) => t.id === id);
      if (!tool) {
        tool = { id, title: "", kind: "", status: "pending", locations: [], text: "" };
        msg.tools.push(tool);
      }
      if (update.title) tool.title = update.title;
      if (update.kind) tool.kind = update.kind;
      if (update.status) tool.status = update.status;
      if (Array.isArray(update.locations)) {
        tool.locations = update.locations
          .map((l: any) => (typeof l === "string" ? l : l?.path ?? ""))
          .filter(Boolean);
      }
      const contentText = extractToolText(update.content);
      if (contentText) tool.text = contentText;
      this.scheduleRender();
      return;
    }
  }

  private getAssistantForChunk(messageId?: string): UiMessage | null {
    if (!this.replaying && this.currentAssistant) return this.currentAssistant;
    const id = this.replaying
      ? "r-a-" + (messageId ?? "main")
      : "a-" + (messageId ?? Date.now());
    let msg = this.messages.find((m) => m.id === id && m.role === "assistant");
    if (!msg) {
      msg = {
        id,
        role: "assistant",
        text: "",
        thoughts: "",
        tools: [],
        done: this.replaying,
      };
      this.messages.push(msg);
    }
    return msg;
  }

  private getLastAssistant(): UiMessage | null {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      if (this.messages[i].role === "assistant") return this.messages[i];
    }
    return null;
  }

  private async handleAgentRequest(method: string, params: any): Promise<any> {
    if (method === "session/request_permission") {
      const toolCall = params?.toolCall ?? {};
      const options: { optionId: string; name?: string; kind?: string }[] = Array.isArray(
        params?.options
      )
        ? params.options
        : [];
      let detail = "";
      const raw = toolCall.rawInput ?? toolCall.content ?? toolCall.locations;
      if (raw !== undefined) {
        try {
          detail = typeof raw === "string" ? raw : JSON.stringify(raw, null, 2);
        } catch {
          detail = String(raw);
        }
        if (detail.length > 4000) detail = detail.slice(0, 4000) + "\n…";
      }
      this.permissionOpen = true;
      const optionId = await new Promise<string | null>((resolve) => {
        const modal = new PermissionModal(
          this.app,
          toolCall.title ?? "工具调用",
          detail,
          options,
          resolve
        );
        modal.open();
      });
      this.permissionOpen = false;
      if (this.busy) this.armIdleTimer();
      if (!optionId) return { outcome: { outcome: "cancelled" } };
      return { outcome: { outcome: "selected", optionId } };
    }
    throw new Error(`不支持的客户端请求：${method}`);
  }

  // ------------------------------------------------------------- Rendering

  private scheduleRender(): void {
    if (this.renderScheduled) return;
    this.renderScheduled = true;
    window.setTimeout(() => {
      this.renderScheduled = false;
      this.renderNow();
    }, 80);
  }

  private renderNow(): void {
    if (!this.messagesEl) return;
    if (!this.messages.length) {
      this.messagesEl.empty();
      this.renderEmptyState();
      return;
    }
    this.messagesEl.empty();
    for (const msg of this.messages) {
      if (msg.role === "user") {
        const row = this.messagesEl.createDiv({ cls: "doubao-row is-user" });
        row.createDiv({ cls: "doubao-bubble-user", text: msg.text });
        continue;
      }
      const row = this.messagesEl.createDiv({ cls: "doubao-row is-assistant" });
      const avatar = row.createDiv({ cls: "doubao-avatar", attr: { "aria-label": "豆包" } });
      const body = row.createDiv({ cls: "doubao-assistant-body" });

      if (msg.thoughts) {
        const det = body.createEl("details", { cls: "doubao-thought" });
        det.createEl("summary", { text: "思考过程" });
        det.createDiv({ cls: "doubao-thought-text", text: msg.thoughts });
      }

      if (msg.tools.length) {
        const toolsWrap = body.createDiv({ cls: "doubao-tools" });
        for (const tool of msg.tools) {
          this.renderTool(toolsWrap, tool);
        }
      }

      if (msg.text) {
        const md = body.createDiv({ cls: "doubao-md markdown-rendered" });
        const sourcePath = this.app.workspace.getActiveFile()?.path ?? "";
        void MarkdownRenderer.render(this.app, msg.text, md, sourcePath, this);
      }

      if (!msg.done && !msg.text && !msg.tools.length) {
        const typing = body.createDiv({ cls: "doubao-typing" });
        typing.createSpan({ cls: "doubao-dot" });
        typing.createSpan({ cls: "doubao-dot" });
        typing.createSpan({ cls: "doubao-dot" });
      }

      if (msg.error) {
        const errBox = body.createDiv({ cls: "doubao-error" });
        errBox.setText(`出错：${msg.error}`);
      }
    }
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  private renderTool(parent: HTMLElement, tool: UiTool): void {
    const det = parent.createEl("details", { cls: "doubao-tool" });
    const summary = det.createEl("summary", { cls: "doubao-tool-summary" });
    const status = tool.status || "pending";
    const dot = summary.createSpan({ cls: `doubao-tool-status is-${status}` });
    if (status === "completed") dot.setText("✓");
    else if (status === "failed") dot.setText("✗");
    else dot.addClass("is-spin");

    summary.createSpan({
      cls: "doubao-tool-title",
      text: tool.title || "工具调用",
    });
    const loc = tool.locations[0];
    if (loc) {
      summary.createSpan({ cls: "doubao-tool-loc", text: basename(loc) });
    }

    if (tool.locations.length || tool.text) {
      const content = det.createDiv({ cls: "doubao-tool-content" });
      for (const l of tool.locations) {
        content.createDiv({ cls: "doubao-tool-path", text: l });
      }
      if (tool.text) {
        content.createEl("pre", { cls: "doubao-tool-text", text: tool.text });
      }
    }
  }

  private renderEmptyState(): void {
    const empty = this.messagesEl.createDiv({ cls: "doubao-empty" });
    const logo = empty.createDiv({ cls: "doubao-empty-logo", attr: { "aria-label": "豆包" } });
    empty.createDiv({ cls: "doubao-empty-title", text: "今天想让豆包做点什么？" });
    empty.createDiv({
      cls: "doubao-empty-sub",
      text: "你的笔记库就是豆包的工作目录，它可以读笔记、改文件、跑命令。",
    });
    const suggestions = empty.createDiv({ cls: "doubao-suggestions" });
    const items = ["总结我最近改过的笔记", "帮我检查这篇笔记里的错误", "在当前文件夹里找资料"];
    for (const text of items) {
      const btn = suggestions.createEl("button", { cls: "doubao-suggestion", text });
      btn.onclick = () => {
        this.textareaEl.value = text;
        this.textareaEl.focus();
        this.autoGrowTextarea();
      };
    }
  }

  // ----------------------------------------------------------------- Drawer

  private async toggleDrawer(force?: boolean): Promise<void> {
    const next = force ?? !this.drawerOpen;
    this.drawerOpen = next;
    this.drawerEl.toggleClass("is-open", next);
    this.backdropEl.toggleClass("is-open", next);
    if (next) await this.refreshDrawer();
  }

  private updateDrawerTabs(): void {
    this.tabAcp.toggleClass("is-active", this.drawerTab === "acp");
    this.tabApp.toggleClass("is-active", this.drawerTab === "app");
    this.drawerSearchEl.value = "";
  }

  private async refreshDrawer(): Promise<void> {
    this.drawerBodyEl.empty();
    this.drawerBodyEl.createDiv({ cls: "doubao-drawer-loading", text: "正在加载…" });
    try {
      if (this.drawerTab === "acp") {
        const client = await this.ensureStarted();
        const res = await client.listSessions(this.getVaultPath());
        const all: AcpSessionInfo[] = Array.isArray(res?.sessions) ? res.sessions : [];
        const vp = this.getVaultPath();
        const local = all.filter((s) => !s.cwd || s.cwd === vp);
        this.acpSessions = (local.length ? local : all).slice().sort((a, b) => {
          return String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""));
        });
      } else if (!this.appSessionsCache) {
        const cli = resolveDoubaoPath(this.settings.cliPath);
        this.appSessionsCache = await listAppSessions(cli, buildEnv(cli));
      }
    } catch (err) {
      this.drawerBodyEl.empty();
      this.drawerBodyEl.createDiv({
        cls: "doubao-drawer-error",
        text: `加载失败：${errorMessage(err)}`,
      });
      return;
    }
    this.renderDrawerList();
  }

  private renderDrawerList(): void {
    this.drawerBodyEl.empty();
    const q = (this.drawerSearchEl.value || "").trim().toLowerCase();

    if (this.drawerTab === "acp") {
      const sessions = this.acpSessions.filter(
        (s) => !q || (s.title || "").toLowerCase().includes(q)
      );
      if (!sessions.length) {
        this.drawerBodyEl.createDiv({
          cls: "doubao-drawer-empty",
          text: "还没有 Obsidian 对话",
        });
        return;
      }
      for (const s of sessions) {
        const item = this.drawerBodyEl.createDiv({ cls: "doubao-history-item has-actions" });
        if (s.sessionId === this.sessionId) item.addClass("is-active");
        item.createDiv({ cls: "doubao-history-title", text: s.title || "未命名对话" });
        item.createDiv({ cls: "doubao-history-meta", text: fmtDate(s.updatedAt) });

        const actions = item.createDiv({ cls: "doubao-history-actions" });
        const renameBtn = actions.createEl("button", {
          cls: "doubao-history-action",
          attr: { "aria-label": "重命名", title: "重命名" },
        });
        setIcon(renameBtn, "pencil");
        renameBtn.onclick = (evt: MouseEvent) => {
          evt.stopPropagation();
          this.promptRenameSession(s);
        };

        const delBtn = actions.createEl("button", {
          cls: "doubao-history-action is-danger",
          attr: { "aria-label": "删除", title: "删除" },
        });
        setIcon(delBtn, "trash-2");
        delBtn.onclick = (evt: MouseEvent) => {
          evt.stopPropagation();
          this.promptDeleteSession(s);
        };

        item.onclick = () => void this.switchToAcpSession(s.sessionId);
      }
      return;
    }

    const all = this.appSessionsCache ?? [];
    const sessions = all.filter((s) => !q || (s.title || "").toLowerCase().includes(q));
    if (!sessions.length) {
      this.drawerBodyEl.createDiv({
        cls: "doubao-drawer-empty",
        text: q ? "没有匹配的对话" : "没有找到豆包 App 对话",
      });
      return;
    }
    for (const s of sessions) {
      const item = this.drawerBodyEl.createDiv({ cls: "doubao-history-item is-app" });
      item.createDiv({ cls: "doubao-history-title", text: s.title || "未命名对话" });
      item.createDiv({ cls: "doubao-history-meta", text: fmtDate(s.updated_at) });
      item.onclick = () => void this.openAppTranscript(s);
    }
  }

  private async switchToAcpSession(id: string): Promise<void> {
    if (this.busy) {
      new Notice("请先停止当前任务");
      return;
    }
    if (id === this.sessionId) {
      await this.toggleDrawer(false);
      return;
    }
    try {
      await this.loadSessionById(id);
      await this.toggleDrawer(false);
    } catch (err) {
      new Notice(`载入对话失败：${errorMessage(err)}`);
      this.setStatus("就绪");
    }
  }

  private promptRenameSession(s: AcpSessionInfo): void {
    const modal = new RenameSessionModal(this.app, s.title || "", (title) => {
      if (!title || title === s.title) return;
      void this.doRenameSession(s, title);
    });
    modal.open();
  }

  private async doRenameSession(s: AcpSessionInfo, title: string): Promise<void> {
    try {
      const cli = resolveDoubaoPath(this.settings.cliPath);
      await renameSession(cli, buildEnv(cli), s.sessionId, title, s);
      s.title = title;
      new Notice("已重命名对话");
      await this.refreshDrawer();
    } catch (err) {
      new Notice(`重命名失败：${errorMessage(err)}`);
    }
  }

  private promptDeleteSession(s: AcpSessionInfo): void {
    if (s.sessionId === this.sessionId && this.busy) {
      new Notice("请先停止当前任务");
      return;
    }
    const modal = new DeleteSessionModal(this.app, s.title || "未命名对话", (ok) => {
      if (ok) void this.doDeleteSession(s);
    });
    modal.open();
  }

  private async doDeleteSession(s: AcpSessionInfo): Promise<void> {
    try {
      const cli = resolveDoubaoPath(this.settings.cliPath);
      await deleteSession(cli, buildEnv(cli), s.sessionId, s);
      new Notice("已删除对话");
      if (s.sessionId === this.sessionId) {
        this.sessionId = null;
        this.settings.lastSessionId = "";
        await this.plugin.saveSettings();
        await this.createNewSession();
      }
      await this.refreshDrawer();
    } catch (err) {
      new Notice(`删除失败：${errorMessage(err)}`);
    }
  }

  private async openAppTranscript(s: AppSession): Promise<void> {
    try {
      this.setStatus("正在读取对话…");
      const cli = resolveDoubaoPath(this.settings.cliPath);
      const turns = await exportAppSession(cli, buildEnv(cli), s.session_id);
      new TranscriptModal(this.app, s, turns).open();
      this.setStatus("就绪");
    } catch (err) {
      new Notice(`读取失败：${errorMessage(err)}`);
      this.setStatus("就绪", true);
    }
  }

  private async startNewConversation(): Promise<void> {
    if (this.busy) {
      new Notice("请先停止当前任务");
      return;
    }
    try {
      await this.toggleDrawer(false);
      await this.createNewSession();
      this.appSessionsCache = null;
    } catch (err) {
      new Notice(`新建对话失败：${errorMessage(err)}`);
    }
  }
}