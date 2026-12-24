import {
  App,
  FileSystemAdapter,
  ItemView,
  MarkdownRenderer,
  Modal,
  Notice,
  setIcon,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import { AcpClient } from "./acp";
import { buildEnv, parseExtraArgs, resolveDoubaoPath } from "./cli";
import type DoubaoCodePlugin from "./main";
import { effortLabel, modeLabel } from "./settings";
import type { PersistedConversationTab } from "./settings";
import {
  AppSession,
  AppTranscriptTurn,
  deleteSession,
  exportAppSession,
  listAppSessions,
  renameSession,
} from "./apphistory";

export const VIEW_TYPE_DOUBAO = "doubao-code-view";

/** 回合完全静默多久后才触发兜底取消（见 armIdleTimer）。 */
const TURN_SILENCE_GUARD_MS = 10 * 60 * 1000;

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

interface ConversationTab extends PersistedConversationTab {
  messages: UiMessage[];
  configOptions: any[];
  modeOptions: ModeOption[];
  currentModeId: string;
  /** Whether messages/config have been loaded from ACP in this runtime. */
  loaded: boolean;
  /** This tab's turn is currently running (parallel across tabs). */
  busy: boolean;
  /** Assistant message receiving chunks during an active turn in this tab. */
  currentAssistant: UiMessage | null;
  /** Required quote state (mirrors optional persisted fields). */
  quotedText: string;
  quoteNotePath: string;
  quoteNoteName: string;
}

export type QuoteQuickAction = "explain" | "quiz" | "summary";

export interface QuotePayload {
  text: string;
  notePath?: string;
  noteName?: string;
}

const QUOTE_ACTION_PROMPTS: Record<QuoteQuickAction, string> = {
  explain:
    "请解释下面这段内容：讲清楚它的含义、关键概念和上下逻辑；如果有公式或术语，请拆开说明，必要时用一个例子帮助理解。",
  quiz:
    "请根据下面这段内容出 3 道相关的练习题，由易到难，先只出题、不要给答案；等我作答后再帮我批改和讲解。",
  summary: "请用简洁的要点总结下面这段内容，保留关键结论和必要细节。",
};

function quoteMarkdown(text: string): string {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
}

function buildPromptWithQuote(
  instruction: string,
  quote: { quotedText?: string; quoteNotePath?: string; quoteNoteName?: string }
): string {
  const quoted = (quote.quotedText || "").trim();
  if (!quoted) return instruction;
  const source = quote.quoteNotePath || quote.quoteNoteName || "";
  const sourceLine = source ? `（引用自 Obsidian 笔记：${source}）\n` : "";
  return `${instruction}\n\n${sourceLine}${quoteMarkdown(quoted)}`;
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
    contentEl.createEl("div", { cls: "doubao-permission-eyebrow", text: "AI 请求权限" });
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
    contentEl.createEl("div", { cls: "doubao-transcript-eyebrow", text: "App 历史对话 · 只读" });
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
  private initializing = false;
  private closing = false;
  /** Sessions whose `session/load` replay is in progress. */
  private replayingSessions = new Set<string>();
  /** setTimeout handles for the per-session silence guard. */
  private idleTimers = new Map<string, number>();
  /** Number of open permission dialogs per session. */
  private permissionPending = new Map<string, number>();
  /** Resolves when the initial session restore / creation has finished. */
  private readyPromise: Promise<void> | null = null;

  private rootEl!: HTMLElement;
  private tabsListEl!: HTMLElement;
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

  private quoteBarEl!: HTMLElement;
  private quoteSourceEl!: HTMLElement;
  private quotePreviewEl!: HTMLElement;

  private drawerOpen = false;
  private drawerTab: "acp" | "app" = "acp";
  private acpSessions: AcpSessionInfo[] = [];
  private appSessionsCache: AppSession[] | null = null;

  /** Browser-like open conversation tabs. The active one mirrors sessionId/messages below. */
  private tabs: ConversationTab[] = [];
  private tabPersistTimer: number | null = null;

  private configOptions: any[] = [];
  private modeOptions: ModeOption[] = [];
  private currentModeId = "";

  private renderScheduled = false;
  private fileOpenRef: any = null;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: DoubaoCodePlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_DOUBAO;
  }

  getDisplayText(): string {
    return "Doubaodian";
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
    this.tabs = [];
    this.messages = [];
    this.sessionId = null;
    this.replayingSessions.clear();
    this.permissionPending.clear();
    this.initializing = false;
    this.contentEl.empty();
    this.contentEl.addClass("doubao-code-view");
    this.buildUI();
    this.renderTabs();
    this.renderNow();
    if (this.fileOpenRef) this.app.workspace.offref(this.fileOpenRef);
    this.fileOpenRef = this.app.workspace.on("file-open", (file: TFile | null) => {
      if (!file || !file.path) return;
      const tab = this.currentTab();
      if (!tab) return;
      if (tab.lastFilePath !== file.path) {
        tab.lastFilePath = file.path;
        this.schedulePersistTabs();
      }
    });
    this.readyPromise = this.initSession();
  }

  async onClose(): Promise<void> {
    this.closing = true;
    this.clearAllIdleTimers();
    this.clearTabPersistTimer();
    this.saveActiveTabSnapshot();
    this.writeTabsToSettings();
    void this.plugin.saveSettings();
    if (this.fileOpenRef) {
      this.app.workspace.offref(this.fileOpenRef);
      this.fileOpenRef = null;
    }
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
    brand.createSpan({ cls: "doubao-brand-logo", attr: { "aria-label": "Doubaodian" } });
    brand.createSpan({ cls: "doubao-title", text: "Doubaodian" });
    topbar.createDiv({ cls: "doubao-topbar-spacer" });

    const newBtnTop = topbar.createEl("button", {
      cls: "doubao-icon-btn",
      attr: { "aria-label": "新对话标签页", title: "新对话" },
    });
    setIcon(newBtnTop, "square-pen");
    newBtnTop.onclick = () => void this.startNewConversation();

    // Browser-like conversation tab strip
    const tabStrip = this.rootEl.createDiv({ cls: "doubao-tab-strip" });
    this.tabsListEl = tabStrip.createDiv({ cls: "doubao-tabs-list" });
    const addTabBtn = tabStrip.createEl("button", {
      cls: "doubao-tab-add",
      attr: { "aria-label": "新对话标签页", title: "新对话" },
    });
    setIcon(addTabBtn, "plus");
    addTabBtn.onclick = () => void this.startNewConversation();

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
    this.tabApp = tabs.createEl("button", { cls: "doubao-tab", text: "App 历史" });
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

    // Quoted note selection card + quick actions (shown after quoting text into this tab)
    this.quoteBarEl = footer.createDiv({ cls: "doubao-quote-bar is-hidden" });
    const quoteHead = this.quoteBarEl.createDiv({ cls: "doubao-quote-head" });
    const quoteIcon = quoteHead.createSpan({ cls: "doubao-quote-icon" });
    setIcon(quoteIcon, "quote");
    this.quoteSourceEl = quoteHead.createSpan({ cls: "doubao-quote-source" });
    const quoteRemove = quoteHead.createEl("button", {
      cls: "doubao-quote-remove",
      attr: { type: "button", "aria-label": "取消引用", title: "取消引用" },
    });
    setIcon(quoteRemove, "x");
    quoteRemove.onclick = () => void this.clearActiveQuote();
    this.quotePreviewEl = this.quoteBarEl.createDiv({ cls: "doubao-quote-preview" });
    const quoteActions = this.quoteBarEl.createDiv({ cls: "doubao-quote-actions" });
    const actions: { id: QuoteQuickAction; label: string; icon: string; tip: string }[] = [
      { id: "explain", label: "解释", icon: "book-open", tip: "让 AI 解释这段内容" },
      { id: "quiz", label: "出题", icon: "list-checks", tip: "根据这段内容出几道练习题" },
      { id: "summary", label: "总结", icon: "file-text", tip: "总结这段内容" },
    ];
    for (const action of actions) {
      const btn = quoteActions.createEl("button", {
        cls: "doubao-quote-action" + (action.id === "explain" ? " is-primary" : ""),
        attr: { type: "button", title: action.tip },
      });
      const ic = btn.createSpan({ cls: "doubao-quote-action-icon" });
      setIcon(ic, action.icon);
      btn.createSpan({ text: action.label });
      btn.onclick = () => void this.sendQuoteAction(action.id);
    }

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
        placeholder: "给 AI 发消息…  Enter 发送，Shift+Enter 换行",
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
    this.textareaEl.addEventListener("input", () => {
      const tab = this.currentTab();
      if (!tab) return;
      tab.draft = this.textareaEl.value;
      this.schedulePersistTabs();
    });
    this.sendBtn = composer.createEl("button", { cls: "doubao-send-btn", text: "发送" });
    this.sendBtn.onclick = () => void this.onSend();

    this.statusEl = footer.createDiv({ cls: "doubao-status", text: "正在连接 CLI…" });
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
            for (const tab of this.tabs) {
              tab.busy = false;
              tab.currentAssistant = null;
              for (const m of tab.messages) m.done = true;
            }
            this.clearAllIdleTimers();
            this.updateSendButton();
            this.renderTabs();
            if (this.messagesEl) this.renderNow();
            this.setStatus(`CLI 已退出（${code ?? "?"}）`, true);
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

  private makeTab(init: Partial<ConversationTab> & { sessionId: string }): ConversationTab {
    return {
      sessionId: init.sessionId,
      title: init.title ?? "",
      lastFilePath: init.lastFilePath ?? "",
      draft: init.draft ?? "",
      quotedText: init.quotedText ?? "",
      quoteNotePath: init.quoteNotePath ?? "",
      quoteNoteName: init.quoteNoteName ?? "",
      messages: init.messages ?? [],
      configOptions: init.configOptions ?? [],
      modeOptions: init.modeOptions ?? [],
      currentModeId: init.currentModeId ?? "",
      loaded: init.loaded ?? false,
      busy: init.busy ?? false,
      currentAssistant: init.currentAssistant ?? null,
    };
  }

  private currentTab(): ConversationTab | null {
    if (!this.sessionId) return null;
    return this.tabs.find((t) => t.sessionId === this.sessionId) ?? null;
  }

  private tabBySession(sessionId?: string | null): ConversationTab | null {
    if (!sessionId) return null;
    return this.tabs.find((t) => t.sessionId === sessionId) ?? null;
  }

  private isActiveBusy(): boolean {
    return !!this.currentTab()?.busy;
  }

  private currentNotePath(): string {
    try {
      return this.app.workspace.getActiveFile()?.path ?? "";
    } catch {
      return "";
    }
  }

  private displayTabTitle(tab: ConversationTab): string {
    const stored = (tab.title || "").trim();
    if (stored && stored !== "新对话") return stored;
    const first = tab.messages
      .find((m) => m.role === "user")
      ?.text.replace(/\s+/g, " ")
      .trim();
    if (first) return first.length > 16 ? first.slice(0, 16) + "…" : first;
    return "新对话";
  }

  private saveActiveTabSnapshot(): void {
    const tab = this.currentTab();
    if (!tab) return;
    tab.messages = this.messages;
    tab.configOptions = this.configOptions;
    tab.modeOptions = this.modeOptions;
    tab.currentModeId = this.currentModeId;
    if (this.textareaEl) tab.draft = this.textareaEl.value;
  }

  private writeTabsToSettings(): void {
    const active = this.currentTab();
    this.settings.openTabs = this.tabs.map((t) => ({
      sessionId: t.sessionId,
      title: t.title,
      lastFilePath: t.lastFilePath,
      draft: t.draft,
      quotedText: t.quotedText || undefined,
      quoteNotePath: t.quoteNotePath || undefined,
      quoteNoteName: t.quoteNoteName || undefined,
    }));
    this.settings.activeTabId = active?.sessionId ?? "";
    if (active) this.settings.lastSessionId = active.sessionId;
  }

  private schedulePersistTabs(): void {
    if (this.tabPersistTimer !== null) return;
    this.tabPersistTimer = window.setTimeout(() => {
      this.tabPersistTimer = null;
      void this.persistTabsNow();
    }, 350);
  }

  private clearTabPersistTimer(): void {
    if (this.tabPersistTimer !== null) {
      window.clearTimeout(this.tabPersistTimer);
      this.tabPersistTimer = null;
    }
  }

  private async persistTabsNow(): Promise<void> {
    this.clearTabPersistTimer();
    this.saveActiveTabSnapshot();
    this.writeTabsToSettings();
    await this.plugin.saveSettings();
  }

  private async initSession(): Promise<void> {
    if (this.initializing) return;
    this.initializing = true;
    try {
      await this.ensureStarted();
      const stored = Array.isArray(this.settings.openTabs) ? this.settings.openTabs : [];
      this.tabs = stored
        .filter((t) => t && typeof t.sessionId === "string" && t.sessionId)
        .map((t) =>
          this.makeTab({
            sessionId: t.sessionId,
            title: t.title ?? "",
            lastFilePath: t.lastFilePath ?? "",
            draft: t.draft ?? "",
            quotedText: t.quotedText ?? "",
            quoteNotePath: t.quoteNotePath ?? "",
            quoteNoteName: t.quoteNoteName ?? "",
            loaded: false,
          })
        );

      if (this.tabs.length) {
        const wanted = this.settings.activeTabId || this.settings.lastSessionId;
        const target = this.tabs.find((t) => t.sessionId === wanted) ?? this.tabs[this.tabs.length - 1];
        try {
          await this.activateTab(target, { initial: true, restoreFile: false });
        } catch (err) {
          console.warn("[doubao-code] 恢复标签页失败，尝试其他标签页", err);
          this.tabs = this.tabs.filter((t) => t.sessionId !== target.sessionId);
          if (this.tabs.length) {
            await this.activateTab(this.tabs[this.tabs.length - 1], { initial: true });
          } else {
            await this.createNewTab();
          }
        }
        if (this.settings.startupBehavior === "new") {
          await this.createNewTab();
        }
        return;
      }

      if (this.settings.startupBehavior === "last" && this.settings.lastSessionId) {
        const tab = this.makeTab({
          sessionId: this.settings.lastSessionId,
          lastFilePath: this.currentNotePath(),
          loaded: false,
        });
        this.tabs.push(tab);
        try {
          await this.activateTab(tab, { initial: true });
          return;
        } catch (err) {
          console.warn("[doubao-code] 恢复上次对话失败，改为新开对话", err);
          this.tabs = [];
        }
      }
      await this.createNewTab();
    } catch (err) {
      this.setStatus(`连接失败：${errorMessage(err)}`, true);
      this.showFatal(`无法连接 CLI：${errorMessage(err)}`);
    } finally {
      this.initializing = false;
    }
  }

  private restoreTabState(tab: ConversationTab): void {
    this.sessionId = tab.sessionId;
    this.messages = tab.messages;
    this.configOptions = tab.configOptions;
    this.modeOptions = tab.modeOptions;
    this.currentModeId = tab.currentModeId;
    if (this.textareaEl) {
      this.textareaEl.value = tab.draft || "";
      this.autoGrowTextarea();
    }
    this.renderModelSelect();
    this.renderEffortSelect();
    this.renderModeSelect();
    this.renderQuoteBar();
    this.updateSendButton();
    this.renderTabs();
    this.renderNow();
  }

  private async loadTabSession(tab: ConversationTab): Promise<void> {
    const client = await this.ensureStarted();
    this.restoreTabState(tab);
    this.replayingSessions.add(tab.sessionId);
    this.configOptions = [];
    this.modeOptions = [];
    this.currentModeId = "";
    this.setStatus("正在载入对话…");
    try {
      const res = await client.loadSession(tab.sessionId, this.getVaultPath());
      this.applySessionState(res);
      if (res?.title && !tab.title) tab.title = res.title;
      for (const m of tab.messages) m.done = true;
      tab.loaded = true;
      if (tab.sessionId === this.sessionId) {
        this.saveActiveTabSnapshot();
        this.setStatus("就绪");
        this.renderTabs();
        this.renderNow();
      }
      await this.persistTabsNow();
    } finally {
      this.replayingSessions.delete(tab.sessionId);
    }
  }

  private async activateTab(
    tab: ConversationTab,
    opts: { restoreFile?: boolean; initial?: boolean; closeDrawer?: boolean } = {}
  ): Promise<void> {
    if (!opts.initial && tab.sessionId === this.sessionId) {
      if (opts.closeDrawer) await this.toggleDrawer(false);
      return;
    }
    const prev = this.currentTab();
    const prevSessionId = this.sessionId;
    if (prev && prev.sessionId !== tab.sessionId) {
      prev.lastFilePath = this.currentNotePath() || prev.lastFilePath;
      prev.draft = this.textareaEl?.value ?? prev.draft;
      this.saveActiveTabSnapshot();
    }

    if (tab.loaded) {
      this.restoreTabState(tab);
      this.setStatus(tab.busy ? "正在思考…" : "就绪");
      await this.persistTabsNow();
    } else {
      try {
        await this.loadTabSession(tab);
      } catch (err) {
        this.replayingSessions.delete(tab.sessionId);
        if (prev && prevSessionId) {
          this.restoreTabState(prev);
        }
        throw err;
      }
    }

    if (opts.restoreFile) {
      try {
        await this.restoreNoteForTab(tab);
      } catch (err) {
        console.warn("[doubao-code] 切换关联文件失败", err);
      }
    }
    if (opts.closeDrawer) await this.toggleDrawer(false);
    if (!tab.busy && this.textareaEl) {
      try {
        this.textareaEl.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }

  private async restoreNoteForTab(tab: ConversationTab): Promise<void> {
    const path = tab.lastFilePath;
    if (!path) return;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    let leaf =
      leaves.find((l) => ((l.view as any).file as TFile | undefined)?.path === path) ?? null;
    if (!leaf) {
      const recent = this.app.workspace.getMostRecentLeaf();
      leaf =
        recent && recent.view?.getViewType?.() === "markdown"
          ? recent
          : leaves[0] ?? this.app.workspace.getLeaf("tab");
    }
    if (!leaf) return;
    const current = (leaf.view as any).file as TFile | undefined;
    if (!current || current.path !== path) {
      await leaf.openFile(file, { active: false });
    }
    this.app.workspace.setActiveLeaf(leaf, { focus: false });
  }

  private async createNewTab(): Promise<void> {
    const client = await this.ensureStarted();
    const prev = this.currentTab();
    if (prev) {
      prev.lastFilePath = this.currentNotePath() || prev.lastFilePath;
      prev.draft = this.textareaEl?.value ?? prev.draft;
      this.saveActiveTabSnapshot();
    }
    const res = await client.newSession(this.getVaultPath());
    const tab = this.makeTab({
      sessionId: res.sessionId,
      title: "新对话",
      lastFilePath: this.currentNotePath(),
      loaded: true,
    });
    this.tabs.push(tab);
    this.sessionId = tab.sessionId;
    this.messages = tab.messages;
    this.configOptions = tab.configOptions;
    this.modeOptions = tab.modeOptions;
    this.currentModeId = tab.currentModeId;
    if (this.textareaEl) {
      this.textareaEl.value = "";
      this.autoGrowTextarea();
    }
    this.renderQuoteBar();
    this.renderTabs();
    this.renderModelSelect();
    this.renderEffortSelect();
    this.renderModeSelect();
    this.applySessionState(res);
    await this.applyDefaults();
    this.saveActiveTabSnapshot();
    this.settings.lastSessionId = tab.sessionId;
    await this.persistTabsNow();
    this.setStatus("就绪");
    this.updateSendButton();
    this.renderNow();
    if (this.textareaEl) {
      try {
        this.textareaEl.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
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
      this.saveActiveTabSnapshot();
      await this.persistTabsNow();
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
      this.saveActiveTabSnapshot();
      this.settings.defaultEffort = value;
      await this.persistTabsNow();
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
      this.saveActiveTabSnapshot();
      await this.persistTabsNow();
      new Notice(`权限模式：${modeLabel(value)}`);
    } catch (err) {
      new Notice(`切换模式失败：${errorMessage(err)}`);
    }
  }

  // ---------------------------------------------------------------- Messaging

  private async waitUntilReady(): Promise<void> {
    if (this.sessionId && this.client?.isRunning) return;
    try {
      await this.readyPromise;
    } catch {
      /* ignore */
    }
  }

  /** Called by the floating selection toolbar to quote text into the active chat. */
  async addQuote(payload: QuotePayload): Promise<void> {
    await this.waitUntilReady();
    const tab = this.currentTab();
    if (!tab) return;
    const text = (payload.text || "").trim();
    if (!text) return;
    tab.quotedText = text;
    tab.quoteNotePath = payload.notePath || "";
    tab.quoteNoteName = payload.noteName || "";
    if (tab.sessionId === this.sessionId) {
      this.renderQuoteBar();
      try {
        this.textareaEl?.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
    await this.persistTabsNow();
  }

  /** Quote (optionally) and immediately run a quick action such as explain / quiz. */
  async applyQuoteAction(action: QuoteQuickAction, payload?: QuotePayload): Promise<void> {
    if (payload) await this.addQuote(payload);
    await this.sendQuoteAction(action);
  }

  private async clearActiveQuote(): Promise<void> {
    const tab = this.currentTab();
    if (!tab) return;
    tab.quotedText = "";
    tab.quoteNotePath = "";
    tab.quoteNoteName = "";
    this.renderQuoteBar();
    await this.persistTabsNow();
  }

  private renderQuoteBar(): void {
    if (!this.quoteBarEl) return;
    const tab = this.currentTab();
    const quoted = (tab?.quotedText || "").trim();
    if (!tab || !quoted) {
      this.quoteBarEl.addClass("is-hidden");
      return;
    }
    this.quoteBarEl.removeClass("is-hidden");
    const source =
      tab.quoteNoteName || (tab.quoteNotePath ? basename(tab.quoteNotePath) : "") || "当前笔记";
    this.quoteSourceEl.setText(`已引用 · ${source}`);
    const flat = quoted.replace(/\s+/g, " ").trim();
    this.quotePreviewEl.setText(flat.length > 140 ? flat.slice(0, 140) + "…" : flat);
    this.quotePreviewEl.setAttr("title", flat);
  }

  private async onSend(): Promise<void> {
    const tab = this.currentTab();
    if (tab?.busy) {
      if (this.client) {
        this.client.cancel(tab.sessionId);
        this.setStatus("正在停止…");
      }
      return;
    }
    const typed = this.textareaEl.value.trim();
    const hasQuote = !!(tab?.quotedText || "").trim();
    if (!typed && !hasQuote) return;
    const instruction = typed || "请解释一下这段内容。";
    const promptText = tab ? buildPromptWithQuote(instruction, tab) : instruction;
    if (this.textareaEl) {
      this.textareaEl.value = "";
      this.autoGrowTextarea();
    }
    if (tab) {
      tab.draft = "";
      tab.lastFilePath = this.currentNotePath() || tab.lastFilePath;
      tab.quotedText = "";
      tab.quoteNotePath = "";
      tab.quoteNoteName = "";
      this.renderQuoteBar();
    }
    await this.sendPromptText(promptText);
  }

  private async sendQuoteAction(action: QuoteQuickAction): Promise<void> {
    const tab = this.currentTab();
    if (!tab) return;
    if (!(tab.quotedText || "").trim()) return;
    if (tab.busy) {
      new Notice("当前对话正在回复中，请等它完成或先点「停止」");
      return;
    }
    if (!this.sessionId) await this.waitUntilReady();
    const active = this.currentTab();
    if (!active) return;
    const extra = this.textareaEl?.value.trim() || "";
    let instruction = QUOTE_ACTION_PROMPTS[action];
    if (extra) instruction += `\n\n补充要求：${extra}`;
    const promptText = buildPromptWithQuote(instruction, active);
    if (this.textareaEl) {
      this.textareaEl.value = "";
      this.autoGrowTextarea();
    }
    active.draft = "";
    active.lastFilePath = this.currentNotePath() || active.lastFilePath;
    active.quotedText = "";
    active.quoteNotePath = "";
    active.quoteNoteName = "";
    this.renderQuoteBar();
    await this.sendPromptText(promptText);
  }

  private async sendPromptText(promptText: string): Promise<void> {
    if (!this.sessionId) await this.initSession();
    const tab = this.currentTab();
    const client = this.client;
    const sessionId = tab?.sessionId;
    if (!client || !tab || !sessionId) {
      new Notice("尚未连接 CLI");
      return;
    }
    if (tab.busy) {
      new Notice("当前对话正在回复中");
      return;
    }
    const userMsg: UiMessage = {
      id: "u-" + Date.now(),
      role: "user",
      text: promptText,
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
    tab.messages.push(userMsg, assistantMsg);
    tab.currentAssistant = assistantMsg;
    tab.busy = true;
    this.clearIdleTimer(sessionId);
    if (tab.sessionId === this.sessionId) {
      this.messages = tab.messages;
      this.updateSendButton();
      this.setStatus("正在思考…");
      this.renderNow();
    }
    this.renderTabs();

    try {
      const res = await client.prompt(sessionId, promptText);
      assistantMsg.done = true;
      if (res?.stopReason === "cancelled" && !assistantMsg.text) {
        assistantMsg.text = "（已停止）";
      }
      if (tab.sessionId === this.sessionId) {
        this.setStatus("就绪");
      }
    } catch (err) {
      assistantMsg.done = true;
      assistantMsg.error = errorMessage(err);
      if (tab.sessionId === this.sessionId) {
        this.setStatus("出错了", true);
      }
    } finally {
      assistantMsg.done = true;
      tab.busy = false;
      if (tab.currentAssistant === assistantMsg) tab.currentAssistant = null;
      this.clearIdleTimer(sessionId);
      const stillOpen = !!this.tabBySession(sessionId);
      if (stillOpen) {
        if (tab.sessionId === this.sessionId) {
          this.saveActiveTabSnapshot();
          this.updateSendButton();
          this.renderTabs();
          this.renderNow();
        } else {
          new Notice(
            assistantMsg.error
              ? `「${this.displayTabTitle(tab)}」出错了`
              : `「${this.displayTabTitle(tab)}」回复完成`
          );
          this.renderTabs();
        }
        void this.persistTabsNow();
        void this.refreshTabTitles();
      } else if (this.sessionId) {
        this.updateSendButton();
        this.renderTabs();
      }
    }
  }

  /**
   * 兜底看门狗：正常回合由 session/prompt 的响应（stopReason）来收尾，不依赖静默超时。
   * 按会话独立计时；只有「连续 10 分钟没有任何会话更新」且「没有正在运行的工具、
   * 没有待确认权限弹窗」时才取消该会话。
   */
  private armIdleTimer(sessionId?: string | null): void {
    const sid = sessionId || this.sessionId;
    if (!sid) return;
    this.clearIdleTimer(sid);
    const tab = this.tabBySession(sid);
    if (!tab?.busy || this.closing) return;
    const timer = window.setTimeout(() => {
      this.idleTimers.delete(sid);
      this.maybeFinishTurn(sid);
    }, TURN_SILENCE_GUARD_MS);
    this.idleTimers.set(sid, timer);
  }

  private clearIdleTimer(sessionId?: string | null): void {
    if (sessionId) {
      const timer = this.idleTimers.get(sessionId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        this.idleTimers.delete(sessionId);
      }
      return;
    }
    this.clearAllIdleTimers();
  }

  private clearAllIdleTimers(): void {
    for (const timer of this.idleTimers.values()) window.clearTimeout(timer);
    this.idleTimers.clear();
  }

  private maybeFinishTurn(sessionId: string): void {
    const tab = this.tabBySession(sessionId);
    if (!this.client || !tab?.busy) return;
    if ((this.permissionPending.get(sessionId) ?? 0) > 0) return;
    const msg = tab.currentAssistant;
    if (msg) {
      const running = msg.tools.some(
        (t) => t.status !== "completed" && t.status !== "failed"
      );
      if (running) return;
    }
    console.warn(`[doubao-code] 会话 ${sessionId.slice(0, 8)} 长时间无响应，发送 session/cancel 兜底`);
    this.client.cancel(sessionId);
  }

  private autoGrowTextarea(): void {
    if (!this.textareaEl) return;
    this.textareaEl.style.height = "auto";
    this.textareaEl.style.height = Math.min(this.textareaEl.scrollHeight, 180) + "px";
  }

  private updateSendButton(): void {
    if (!this.sendBtn) return;
    const busy = this.isActiveBusy();
    this.sendBtn.setText(busy ? "停止" : "发送");
    this.sendBtn.toggleClass("is-stop", busy);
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
    box.createEl("div", { cls: "doubao-fatal-title", text: "无法连接 CLI" });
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
    const sessionId = typeof params?.sessionId === "string" ? params.sessionId : "";
    const tab = this.tabBySession(sessionId);
    if (!tab) return;
    const update = params?.update;
    if (!update) return;
    if (tab.busy) this.armIdleTimer(sessionId);
    const replaying = this.replayingSessions.has(sessionId);
    const isActive = tab.sessionId === this.sessionId;
    const kind = update.sessionUpdate;

    if (kind === "user_message_chunk") {
      if (!replaying) return;
      const text = update.content?.type === "text" ? update.content.text ?? "" : "";
      if (!text) return;
      const id = "r-u-" + (update.messageId ?? tab.messages.length);
      let msg = tab.messages.find((m) => m.id === id);
      if (!msg) {
        msg = { id, role: "user", text: "", thoughts: "", tools: [], done: true };
        tab.messages.push(msg);
      }
      msg.text += text;
      if (isActive) this.scheduleRender();
      return;
    }

    if (kind === "agent_message_chunk") {
      const text = update.content?.type === "text" ? update.content.text ?? "" : "";
      if (!text) return;
      const msg = this.getAssistantForChunk(tab, update.messageId, replaying);
      if (!msg) return;
      msg.text += text;
      if (isActive) this.scheduleRender();
      return;
    }

    if (kind === "agent_thought_chunk") {
      const text = update.content?.type === "text" ? update.content.text ?? "" : "";
      if (!text) return;
      const msg = this.getAssistantForChunk(tab, update.messageId, replaying);
      if (!msg) return;
      msg.thoughts += text;
      if (isActive) this.scheduleRender();
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const msg = replaying ? this.getLastAssistantFrom(tab.messages) : tab.currentAssistant;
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
      if (isActive) this.scheduleRender();
      return;
    }
  }

  private getAssistantForChunk(
    tab: ConversationTab,
    messageId: string | undefined,
    replaying: boolean
  ): UiMessage | null {
    if (!replaying && tab.currentAssistant) return tab.currentAssistant;
    const id = replaying ? "r-a-" + (messageId ?? "main") : "a-" + (messageId ?? Date.now());
    let msg = tab.messages.find((m) => m.id === id && m.role === "assistant");
    if (!msg) {
      msg = {
        id,
        role: "assistant",
        text: "",
        thoughts: "",
        tools: [],
        done: replaying,
      };
      tab.messages.push(msg);
    }
    return msg;
  }

  private getLastAssistantFrom(messages: UiMessage[]): UiMessage | null {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return messages[i];
    }
    return null;
  }

  private async handleAgentRequest(method: string, params: any): Promise<any> {
    if (method === "session/request_permission") {
      const sessionId = typeof params?.sessionId === "string" ? params.sessionId : "";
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
      this.permissionPending.set(sessionId, (this.permissionPending.get(sessionId) ?? 0) + 1);
      const optionId = await new Promise<string | null>((resolve) => {
        const tab = this.tabBySession(sessionId);
        const prefix =
          tab && tab.sessionId !== this.sessionId ? `「${this.displayTabTitle(tab)}」` : "";
        const modal = new PermissionModal(
          this.app,
          prefix + (toolCall.title ?? "工具调用"),
          detail,
          options,
          resolve
        );
        modal.open();
      });
      const left = (this.permissionPending.get(sessionId) ?? 1) - 1;
      if (left > 0) this.permissionPending.set(sessionId, left);
      else this.permissionPending.delete(sessionId);
      const tab = this.tabBySession(sessionId);
      if (tab?.busy) this.armIdleTimer(sessionId);
      if (!optionId) return { outcome: { outcome: "cancelled" } };
      return { outcome: { outcome: "selected", optionId } };
    }
    throw new Error(`不支持的客户端请求：${method}`);
  }

  // ------------------------------------------------------------- Rendering

  private renderTabs(): void {
    if (!this.tabsListEl) return;
    this.tabsListEl.empty();
    for (const tab of this.tabs) {
      const active = tab.sessionId === this.sessionId;
      const title = this.displayTabTitle(tab);
      const el = this.tabsListEl.createDiv({
        cls:
          "doubao-conv-tab" +
          (active ? " is-active" : "") +
          (tab.busy ? " is-running" : ""),
        attr: {
          title: tab.busy ? `${title} · 回复中…` : title,
          role: "tab",
          "aria-selected": active ? "true" : "false",
        },
      });
      if (tab.busy) el.createSpan({ cls: "doubao-conv-tab-busy", attr: { "aria-label": "回复中" } });
      el.createSpan({ cls: "doubao-conv-tab-title", text: title });
      const closeBtn = el.createEl("button", {
        cls: "doubao-conv-tab-close",
        attr: { type: "button", "aria-label": "关闭标签页", title: "关闭标签页" },
      });
      setIcon(closeBtn, "x");
      closeBtn.onclick = (evt: MouseEvent) => {
        evt.stopPropagation();
        void this.closeTab(tab.sessionId);
      };
      el.onclick = () => void this.switchToTab(tab.sessionId);
      el.onauxclick = (evt: MouseEvent) => {
        if (evt.button === 1) {
          evt.preventDefault();
          void this.closeTab(tab.sessionId);
        }
      };
    }
    const activeEl = this.tabsListEl.querySelector(".doubao-conv-tab.is-active") as HTMLElement | null;
    if (activeEl) {
      window.setTimeout(() => {
        try {
          activeEl.scrollIntoView({ block: "nearest", inline: "nearest" });
        } catch {
          /* ignore */
        }
      }, 0);
    }
  }

  private applyAcpTitles(sessions: AcpSessionInfo[]): void {
    let changed = false;
    for (const s of sessions) {
      if (!s.sessionId || !s.title) continue;
      const tab = this.tabs.find((t) => t.sessionId === s.sessionId);
      if (tab && tab.title !== s.title) {
        tab.title = s.title;
        changed = true;
      }
    }
    if (changed) {
      this.renderTabs();
      this.schedulePersistTabs();
    }
  }

  private async refreshTabTitles(): Promise<void> {
    try {
      const client = this.client;
      if (!client || !client.isRunning) return;
      const res = await client.listSessions(this.getVaultPath());
      const all: AcpSessionInfo[] = Array.isArray(res?.sessions) ? res.sessions : [];
      const vp = this.getVaultPath();
      const local = all.filter((s) => !s.cwd || s.cwd === vp);
      this.applyAcpTitles(local.length ? local : all);
    } catch {
      /* title refresh is best-effort */
    }
  }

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
      const avatar = row.createDiv({ cls: "doubao-avatar", attr: { "aria-label": "AI" } });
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
    const logo = empty.createDiv({ cls: "doubao-empty-logo", attr: { "aria-label": "Doubaodian" } });
    empty.createDiv({ cls: "doubao-empty-title", text: "今天想做点什么？" });
    empty.createDiv({
      cls: "doubao-empty-sub",
      text: "连接豆包与 Obsidian：你的笔记库就是 AI 的工作目录，可以读笔记、改文件、跑命令。",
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
        this.applyAcpTitles(this.acpSessions);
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
        else if (this.tabs.some((t) => t.sessionId === s.sessionId)) item.addClass("is-in-tab");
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

        item.onclick = () => void this.openAcpSession(s);
      }
      return;
    }

    const all = this.appSessionsCache ?? [];
    const sessions = all.filter((s) => !q || (s.title || "").toLowerCase().includes(q));
    if (!sessions.length) {
      this.drawerBodyEl.createDiv({
        cls: "doubao-drawer-empty",
        text: q ? "没有匹配的对话" : "没有找到 App 历史对话",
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

  private async switchToTab(sessionId: string): Promise<void> {
    if (sessionId === this.sessionId) return;
    const tab = this.tabs.find((t) => t.sessionId === sessionId);
    if (!tab) return;
    try {
      await this.activateTab(tab, { restoreFile: true });
    } catch (err) {
      new Notice(`切换对话失败：${errorMessage(err)}`);
      this.setStatus("就绪");
    }
  }

  private async closeTab(sessionId: string): Promise<void> {
    const idx = this.tabs.findIndex((t) => t.sessionId === sessionId);
    if (idx < 0) return;
    const closing = this.tabs[idx];
    if (closing.busy) {
      new Notice("这个对话正在回复中，请先停止再关闭");
      return;
    }
    const wasActive = closing.sessionId === this.sessionId;
    if (wasActive) {
      this.saveActiveTabSnapshot();
      this.sessionId = null;
      this.messages = [];
      this.configOptions = [];
      this.modeOptions = [];
      this.currentModeId = "";
    }
    this.tabs.splice(idx, 1);
    if (!wasActive) {
      this.renderTabs();
      await this.persistTabsNow();
      return;
    }
    if (this.tabs.length) {
      const next = this.tabs[Math.min(idx, this.tabs.length - 1)];
      try {
        await this.activateTab(next, { restoreFile: true });
      } catch (err) {
        new Notice(`切换对话失败：${errorMessage(err)}`);
        await this.createNewTab();
      }
    } else {
      await this.createNewTab();
    }
  }

  private async openAcpSession(s: AcpSessionInfo): Promise<void> {
    let tab = this.tabs.find((t) => t.sessionId === s.sessionId);
    if (!tab) {
      tab = this.makeTab({
        sessionId: s.sessionId,
        title: s.title ?? "",
        lastFilePath: this.currentNotePath(),
        loaded: false,
      });
      this.tabs.push(tab);
    } else if (s.title && tab.title !== s.title) {
      tab.title = s.title;
    }
    try {
      await this.activateTab(tab, { restoreFile: true, closeDrawer: true });
    } catch (err) {
      if (!tab.loaded) {
        this.tabs = this.tabs.filter((t) => t.sessionId !== s.sessionId);
        this.renderTabs();
        await this.persistTabsNow();
      }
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
      const tab = this.tabs.find((t) => t.sessionId === s.sessionId);
      if (tab) {
        tab.title = title;
        this.renderTabs();
        await this.persistTabsNow();
      }
      new Notice("已重命名对话");
      await this.refreshDrawer();
    } catch (err) {
      new Notice(`重命名失败：${errorMessage(err)}`);
    }
  }

  private promptDeleteSession(s: AcpSessionInfo): void {
    const targetTab = this.tabBySession(s.sessionId);
    if (targetTab?.busy) {
      new Notice("这个对话正在回复中，请先停止再删除");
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
      const idx = this.tabs.findIndex((t) => t.sessionId === s.sessionId);
      const wasActive = s.sessionId === this.sessionId;
      if (idx >= 0) {
        if (wasActive) {
          this.sessionId = null;
          this.messages = [];
          this.configOptions = [];
          this.modeOptions = [];
          this.currentModeId = "";
        }
        this.tabs.splice(idx, 1);
        if (wasActive) {
          if (this.tabs.length) {
            const next = this.tabs[Math.min(idx, this.tabs.length - 1)];
            await this.activateTab(next, { restoreFile: true });
          } else {
            await this.createNewTab();
          }
        } else {
          this.renderTabs();
          await this.persistTabsNow();
        }
      } else if (wasActive) {
        this.sessionId = null;
        await this.createNewTab();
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
    try {
      await this.toggleDrawer(false);
      const current = this.currentTab();
      if (
        current &&
        current.messages.length === 0 &&
        !(this.textareaEl?.value || "").trim() &&
        !(current.quotedText || "").trim()
      ) {
        if (this.textareaEl) this.textareaEl.focus();
        return;
      }
      await this.createNewTab();
      this.appSessionsCache = null;
    } catch (err) {
      new Notice(`新建对话失败：${errorMessage(err)}`);
    }
  }
}