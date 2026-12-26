"use client";

import { gotoLine, openSearchPanel } from "@codemirror/search";
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { CornerDownRight, MessageSquarePlus, Search, WrapText } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { fenceLanguageExtension, languageExtension } from "@/components/code/languages";
import { Copy } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import { copyText, LineMenu, selectionOf, type CodeSelection } from "@/components/code/line-menu";
import { schemeTheme } from "@/lib/code-theme";
import { fv } from "@/lib/file-view-text";
import { languageFor } from "@/lib/code-repo";
import {
  formatSelectionReference,
  lineRange,
  locationLabel,
  type LineSelection,
} from "@/lib/selection-copy";

export type { CodeSelection };
import { cn } from "@/lib/utils";


const WRAP_KEY = "shuzi.code.wrap.v1";
const readWrap = () => {
  try {
    return localStorage.getItem(WRAP_KEY) === "on";
  } catch {
    return false;
  }
};

export type CodeReaderProps = {

  path: string;
  text: string;

  lang?: string;

  plain?: boolean;

  onAddToChat?: (selection: CodeSelection) => void;

  linkFor?: (line: number, end?: number) => string;

  line?: number | null;

  scrollLine?: number | null;

  onTopLine?: (line: number) => void;

  actions?: ReactNode;
  className?: string;

  maxHeight?: string;
};







export function CodeReader({
  path,
  text,
  lang,
  plain = false,
  onAddToChat,
  linkFor,
  line,
  scrollLine,
  onTopLine,
  actions,
  className,
  maxHeight,
}: CodeReaderProps) {
  const topLine = useRef(onTopLine);
  useEffect(() => {
    topLine.current = onTopLine;
  }, [onTopLine]);
  const view = useRef<EditorView | null>(null);
  const [wrap, setWrap] = useState(false);
  const [selected, setSelected] = useState<(LineSelection & { text: string }) | null>(null);
  useEffect(() => setWrap(readWrap()), []);
  const toggleWrap = () =>
    setWrap((value) => {
      try {
        localStorage.setItem(WRAP_KEY, value ? "off" : "on");
      } catch {

      }
      return !value;
    });
  const language = lang !== undefined ? lang : languageFor(path);
  const extensions = useMemo<Extension[]>(
    () => [
      plain ? [] : lang !== undefined ? fenceLanguageExtension(lang) : languageExtension(path),
      schemeTheme,
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.contentAttributes.of({ "aria-label": path }),
      wrap ? EditorView.lineWrapping : [],
      EditorView.updateListener.of((update) => {
        if (update.selectionSet) setSelected(selectionOf(update.view));
      }),
      EditorView.domEventHandlers({
        scroll: (_event, v) => {
          if (!topLine.current) return;
          const block = v.lineBlockAtHeight(v.scrollDOM.scrollTop);
          topLine.current(v.state.doc.lineAt(block.from).number);
        },
      }),
    ],
    [path, lang, plain, wrap],
  );

  const jump = useCallback((target: number) => {
    const v = view.current;
    if (!v) return;
    const n = Math.max(1, Math.min(target, v.state.doc.lines));
    const at = v.state.doc.line(n);
    v.dispatch({
      selection: EditorSelection.range(at.from, at.to),
      effects: EditorView.scrollIntoView(at.from, { y: "center" }),
    });
  }, []);
  useEffect(() => {
    if (line) jump(line);
  }, [line, jump, text]);
  useEffect(() => {
    const v = view.current;
    if (!v || !scrollLine) return;
    const n = Math.max(1, Math.min(scrollLine, v.state.doc.lines));
    v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.line(n).from, { y: "start" }) });
  }, [scrollLine]);

  const range = selected ? lineRange(selected) : null;
  const reference = selected
    ? formatSelectionReference({ path, language, selection: selected, text: selected.text })
    : null;

  return (
    <div
      className={cn("bg-background flex min-h-0 flex-col", !maxHeight && "h-full", className)}
      data-slot="code-reader"
    >
      <div className="text-muted-foreground flex items-center gap-1 border-b px-2 py-1 text-xs">
        <span className="min-w-0 flex-1 truncate font-mono" title={path}>
          {path}
          {plain ? <span className="ml-2">· {fv.largeFilePlain()}</span> : null}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={fv.find()}
          title={fv.find()}
          onClick={() => view.current && openSearchPanel(view.current)}
        >
          <Search className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={fv.gotoLine()}
          title={fv.gotoLine()}
          data-action="code-goto-line"
          onClick={() => view.current && gotoLine(view.current)}
        >
          <CornerDownRight className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={fv.wrapLines()}
          title={fv.wrapLines()}
          aria-pressed={wrap}
          data-action="code-wrap"
          onClick={toggleWrap}
        >
          <WrapText className="size-3.5" />
        </Button>
        {actions}
      </div>
      <div className="relative min-h-0 flex-1">
        {selected && range && range[1] >= range[0] && selected.text.trim() ? (
          <div
            className="bg-popover absolute top-2 right-4 z-10 flex items-center gap-1 rounded-md border p-0.5 shadow-sm"
            data-slot="code-selection-bar"
          >
            <span className="text-muted-foreground px-1.5 font-mono text-[11px]">
              {locationLabel(path, range)}
            </span>
            {onAddToChat ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                data-action="code-add-to-chat"
                onClick={() => onAddToChat({ lines: range, text: selected.text })}
              >
                <MessageSquarePlus className="size-3.5" />
                {fv.addToChat()}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              data-action="code-copy-reference"
              onClick={() => reference && void copyText(reference)}
            >
              <Copy className="size-3.5" />
              {fv.copyWithLocation()}
            </Button>
          </div>
        ) : null}
        <LineMenu
          path={path}
          language={language}
          getView={() => view.current}
          onAddToChat={onAddToChat}
          linkFor={linkFor}
          className={cn(!maxHeight && "h-full")}
        >
          <CodeMirror
            value={text}
            height={maxHeight ? undefined : "100%"}
            maxHeight={maxHeight}
            className={cn(!maxHeight && "h-full min-h-0")}
            theme="none"
            editable={false}
            extensions={extensions}
            onCreateEditor={(created) => {
              view.current = created;
              if (line) setTimeout(() => jump(line), 0);
            }}
            basicSetup={{
              lineNumbers: true,
              foldGutter: true,
              autocompletion: false,
              highlightActiveLine: false,
              syntaxHighlighting: !plain,
            }}
          />
        </LineMenu>
      </div>
    </div>
  );
}

export default CodeReader;
