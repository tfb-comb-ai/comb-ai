"use client";

import type { EditorView } from "@codemirror/view";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { languageFor } from "@/lib/code-repo";
import { fv } from "@/lib/file-view-text";
import {
  formatSelectionReference,
  lineRange,
  locationLabel,
  type LineSelection,
} from "@/lib/selection-copy";

export type CodeSelection = { lines: [number, number]; text: string };

export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(fv.copied());
  } catch {
    toast.error(fv.copyFailed());
  }
};


export function selectionOf(view: EditorView): (LineSelection & { text: string }) | null {
  const main = view.state.selection.main;
  if (main.empty) return null;
  const from = view.state.doc.lineAt(main.from);
  const to = view.state.doc.lineAt(main.to);
  return {
    startLine: from.number,
    endLine: to.number,
    endColumn: main.to - to.from + 1,
    text: view.state.sliceDoc(main.from, main.to),
  };
}





export function LineMenu({
  path,
  language,
  getView,
  onAddToChat,
  linkFor,
  className,
  children,
}: {
  path: string;
  language?: string;
  getView: () => EditorView | null;
  onAddToChat?: (selection: CodeSelection) => void;
  linkFor?: (line: number, end?: number) => string;
  className?: string;
  children: ReactNode;
}) {
  const [menu, setMenu] = useState<{
    line: number | null;
    selected: (LineSelection & { text: string }) | null;
  }>({ line: null, selected: null });
  const range = menu.selected ? lineRange(menu.selected) : null;
  const reference = menu.selected
    ? formatSelectionReference({
        path,
        language: language ?? languageFor(path),
        selection: menu.selected,
        text: menu.selected.text,
      })
    : null;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={className}
          onContextMenu={(event) => {
            const view = getView();
            const pos = view?.posAtCoords({ x: event.clientX, y: event.clientY });
            setMenu({
              line: view && pos != null ? view.state.doc.lineAt(pos).number : null,
              selected: view ? selectionOf(view) : null,
            });
          }}
        >
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        {menu.line !== null ? (
          <ContextMenuItem
            data-action="code-copy-line"
            onSelect={() => void copyText(locationLabel(path, [menu.line!, menu.line!]))}
          >
            {fv.copyPathLine()}
          </ContextMenuItem>
        ) : null}
        {range && range[1] > range[0] ? (
          <ContextMenuItem onSelect={() => void copyText(locationLabel(path, range))}>
            {fv.copyPathRange()}
          </ContextMenuItem>
        ) : null}
        {reference ? (
          <ContextMenuItem
            data-action="code-copy-reference-menu"
            onSelect={() => void copyText(reference)}
          >
            {fv.copyWithLocation()}
          </ContextMenuItem>
        ) : null}
        {linkFor && (menu.line !== null || range) ? (
          <ContextMenuItem
            data-action="code-copy-link"
            onSelect={() =>
              void copyText(
                range && range[1] > range[0]
                  ? linkFor(range[0], range[1])
                  : linkFor(menu.line ?? range![0]),
              )
            }
          >
            {fv.copyLink()}
          </ContextMenuItem>
        ) : null}
        {onAddToChat && menu.selected && range ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => onAddToChat({ lines: range, text: menu.selected!.text })}
            >
              {fv.addToChat()}
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
