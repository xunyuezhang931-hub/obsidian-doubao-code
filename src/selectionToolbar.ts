import { MarkdownView, setIcon } from "obsidian";
import type DoubaoCodePlugin from "./main";
import type { QuoteQuickAction, QuotePayload } from "./view";

type ToolbarAction = "quote" | QuoteQuickAction;

interface SelectionInfo {
  payload: QuotePayload;
  rect: { left: number; top: number; bottom: number };
}

const TOOLBAR_ACTIONS: { action: ToolbarAction; label: string; icon: string; title: string; primary?: boolean }[] = [
  { action: "quote", label: "引用", icon: "quote", title: "引用到 Doubaodian 对话框", primary: true },
  { action: "explain", label: "解释", icon: "book-open", title: "让 AI 解释选中的内容" },
  { action: "quiz", label: "出题", icon: "list-checks", title: "根据选中的内容出几道题" },
];

/**
 * Floating toolbar shown when the user selects text with the mouse in a Markdown
 * note. Styled like Doubaodian (blue/white) so it's clearly the plugin's own
 * Obsidian-only affordance. Clicking "引用" puts a quote card into the chat
 * composer; "解释" / "出题" quote and send a ready-made prompt in one click.
 */
export class SelectionToolbar {
  private el: HTMLElement | null = null;
  private hideTimer: number | null = null;

  constructor(private readonly plugin: DoubaoCodePlugin) {}

  register(): void {
    document.addEventListener("mouseup", this.onMouseUp, true);
    document.addEventListener("mousedown", this.onMouseDown, true);
    document.addEventListener("keydown", this.onKeyDown, true);
    window.addEventListener("scroll", this.onScroll, true);
    window.addEventListener("blur", this.onScroll);
  }

  destroy(): void {
    document.removeEventListener("mouseup", this.onMouseUp, true);
    document.removeEventListener("mousedown", this.onMouseDown, true);
    document.removeEventListener("keydown", this.onKeyDown, true);
    window.removeEventListener("scroll", this.onScroll, true);
    window.removeEventListener("blur", this.onScroll);
    this.hide();
  }

  private onMouseUp = (evt: MouseEvent): void => {
    if (evt.button !== 0) return;
    if (this.el && evt.target instanceof Node && this.el.contains(evt.target)) return;
    if (this.hideTimer !== null) window.clearTimeout(this.hideTimer);
    // Let the editor finish updating its selection before reading it.
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = null;
      this.maybeShow();
    }, 25);
  };

  private onMouseDown = (evt: MouseEvent): void => {
    if (this.el && evt.target instanceof Node && this.el.contains(evt.target)) return;
    this.hide();
  };

  private onKeyDown = (evt: KeyboardEvent): void => {
    if (evt.key === "Escape") this.hide();
  };

  private onScroll = (): void => {
    this.hide();
  };

  private readSelection(): SelectionInfo | null {
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!view.containerEl.contains(range.commonAncestorContainer)) return null;

    let text = "";
    try {
      text = view.editor?.getSelection?.() || sel.toString();
    } catch {
      text = sel.toString();
    }
    text = text.replace(/\r/g, "").trim();
    if (!text) return null;
    if (text.length > 6000) text = text.slice(0, 6000) + "\n…";

    const rects = range.getClientRects();
    const box = range.getBoundingClientRect();
    const last = rects.length ? rects[rects.length - 1] : box;
    const rect = {
      left: last.left || box.left,
      top: box.height ? Math.min(last.top, box.top) : last.top,
      bottom: box.bottom || last.bottom,
    };
    if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top)) return null;

    const file = view.file;
    return {
      payload: {
        text,
        notePath: file?.path ?? "",
        noteName: file?.basename ?? "",
      },
      rect,
    };
  }

  private maybeShow(): void {
    this.hide();
    const info = this.readSelection();
    if (!info) return;

    const el = document.createElement("div");
    el.className = "doubaodian-sel-toolbar";
    el.setAttribute("role", "toolbar");
    el.setAttribute("aria-label", "Doubaodian 划词工具条");

    const logo = document.createElement("span");
    logo.className = "doubaodian-sel-logo";
    logo.setAttribute("aria-hidden", "true");
    el.appendChild(logo);

    for (const item of TOOLBAR_ACTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "doubaodian-sel-btn" + (item.primary ? " is-primary" : "");
      btn.title = item.title;
      const ic = document.createElement("span");
      ic.className = "doubaodian-sel-icon";
      try {
        setIcon(ic, item.icon);
      } catch {
        /* icon is best-effort */
      }
      const tx = document.createElement("span");
      tx.className = "doubaodian-sel-label";
      tx.textContent = item.label;
      btn.appendChild(ic);
      btn.appendChild(tx);
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("mouseup", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const payload = info.payload;
        this.hide();
        void this.plugin.handleSelectionAction(item.action, payload);
      });
      el.appendChild(btn);
    }

    document.body.appendChild(el);
    this.el = el;

    const width = el.offsetWidth || 220;
    const height = el.offsetHeight || 36;
    const pad = 8;
    let left = info.rect.left;
    left = Math.max(pad, Math.min(window.innerWidth - width - pad, left));
    let top = info.rect.top - height - 10;
    if (top < pad) top = info.rect.bottom + 10;
    top = Math.max(pad, Math.min(window.innerHeight - height - pad, top));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  private hide(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.el) {
      this.el.remove();
      this.el = null;
    }
  }
}