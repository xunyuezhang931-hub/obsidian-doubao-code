export interface PersistedConversationTab {
  sessionId: string;
  title: string;
  /** Last Obsidian file that was active while this conversation was in use. */
  lastFilePath: string;
  /** Unsent draft text for this tab. */
  draft: string;
  /** Text quoted from an Obsidian note into this conversation's composer. */
  quotedText?: string;
  /** Source note path/name for the quoted text. */
  quoteNotePath?: string;
  quoteNoteName?: string;
}

export interface DoubaoCodeSettings {
  /** Path to the Doubao CLI. Empty = auto detect. */
  cliPath: string;
  /** What to do when the panel opens: resume last session or start a new one. */
  startupBehavior: "last" | "new";
  /** Last ACP session id used in this vault (auto-managed). */
  lastSessionId: string;
  /** Open conversation tabs (auto-managed). */
  openTabs: PersistedConversationTab[];
  /** Active conversation tab id (auto-managed). */
  activeTabId: string;
  /** Preferred model id (empty = CLI default). */
  defaultModel: string;
  /** Preferred reasoning effort (empty = model/CLI default). */
  defaultEffort: string;
  /** Preferred ACP mode id (empty = default). */
  defaultMode: string;
  /** Extra args appended after `doubao acp serve`. */
  extraArgs: string;
}

export const DEFAULT_SETTINGS: DoubaoCodeSettings = {
  cliPath: "",
  startupBehavior: "last",
  lastSessionId: "",
  openTabs: [],
  activeTabId: "",
  defaultModel: "",
  defaultEffort: "",
  defaultMode: "",
  extraArgs: "",
};

export const EFFORT_LABELS: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最大",
};

export function effortLabel(id: string, fallback?: string): string {
  return EFFORT_LABELS[id] ?? fallback ?? id;
}

export const MODE_LABELS: Record<string, string> = {
  default: "总是询问",
  auto: "风险时询问",
  plan: "仅规划",
  bypass_permissions: "全部允许",
};

export function modeLabel(id: string, fallback?: string): string {
  return MODE_LABELS[id] ?? fallback ?? id;
}