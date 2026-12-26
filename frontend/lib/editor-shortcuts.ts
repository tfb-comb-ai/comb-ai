





import { useEffect, useRef, type RefObject } from "react";

export type EditorHandlers = {
  undo?: () => void;
  redo?: () => void;

  copy?: () => string | null;

  paste?: (text: string) => boolean;
};

type Entry = { root: () => HTMLElement | null; handlers: () => EditorHandlers };

export type Shortcut = "undo" | "redo";

export function shortcutOf(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): Shortcut | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && !event.shiftKey) return "redo";
  return null;
}

const TEXT_INPUT =
  /^(text|search|email|url|tel|password|number|date|datetime-local|month|week|time)$/;
const CODE_EDITORS = ".cm-editor, .monaco-editor, .ace_editor, [contenteditable='true']";


export function isTextEditing(
  el: { tagName?: string; type?: string; isContentEditable?: boolean } | null,
): boolean {
  if (!el?.tagName) return false;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT") return TEXT_INPUT.test(el.type || "text");
  if (el.isContentEditable) return true;
  return !!(el as { closest?: (s: string) => unknown }).closest?.(CODE_EDITORS);
}


export function innermost<T>(items: T[], contains: (outer: T, inner: T) => boolean): T | undefined {
  return items.find((item) => !items.some((other) => other !== item && contains(item, other)));
}

const editors = new Set<Entry>();

const visible = (el: HTMLElement | null): el is HTMLElement =>
  !!el?.isConnected && el.getClientRects().length > 0;

function editorFor(target: EventTarget | null): EditorHandlers | undefined {
  const node = target instanceof Node ? target : null;
  const shown = [...editors].filter((e) => visible(e.root()));
  const inside = node ? shown.filter((e) => e.root()!.contains(node)) : [];


  const element = node instanceof Element ? node : node?.parentElement;
  const inDialog = !!element?.closest('[role="dialog"],[role="alertdialog"]');
  const pool = inside.length ? inside : inDialog ? [] : shown;
  return innermost(pool, (outer, inner) => outer.root()!.contains(inner.root()))?.handlers();
}

function onKeyDown(event: KeyboardEvent) {
  const shortcut = shortcutOf(event);
  if (!shortcut || event.defaultPrevented || isTextEditing(event.target as Element)) return;
  const action = editorFor(event.target)?.[shortcut];
  if (!action) return;
  event.preventDefault();
  action();
}

function hasTextSelection() {
  const selection = window.getSelection();
  return !!selection && !selection.isCollapsed && selection.toString().trim() !== "";
}

function onCopy(event: ClipboardEvent) {

  if (isTextEditing(event.target as Element) || hasTextSelection()) return;
  const text = editorFor(event.target)?.copy?.();
  if (!text || !event.clipboardData) return;
  event.clipboardData.setData("text/plain", text);
  event.preventDefault();
}

function onPaste(event: ClipboardEvent) {
  if (isTextEditing(event.target as Element)) return;
  const text = event.clipboardData?.getData("text/plain");
  if (text && editorFor(event.target)?.paste?.(text)) event.preventDefault();
}

function register(entry: Entry): () => void {
  if (!editors.size) {
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
  }
  editors.add(entry);
  return () => {
    editors.delete(entry);
    if (editors.size) return;
    window.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("copy", onCopy);
    document.removeEventListener("paste", onPaste);
  };
}


export function useEditorShortcuts(root: RefObject<HTMLElement | null>, handlers: EditorHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => register({ root: () => root.current, handlers: () => latest.current }), [root]);
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export const pasteKey = () => (isMac() ? "⌘V" : "Ctrl+V");


export const toClip = (kind: string, data: unknown) => JSON.stringify({ shuzi: kind, data });

export function fromClip<T>(text: string, kind: string): T | null {
  try {
    const parsed = JSON.parse(text) as { shuzi?: unknown; data?: T };
    return parsed?.shuzi === kind && parsed.data !== undefined ? parsed.data : null;
  } catch {
    return null;
  }
}
