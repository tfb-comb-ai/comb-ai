"use client";

import { getChunks } from "@codemirror/merge";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useQuery } from "@tanstack/react-query";
import { Columns2, Eye, FileCode2, PanelRight, WrapText } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import { DiffBar } from "@/components/code/diff-bar";
import { LineMenu, type CodeSelection } from "@/components/code/line-menu";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { codeApi, languageFor } from "@/lib/code-repo";
import { codeFileLink } from "@/lib/code-open-file";
import type { CodeDiffFile } from "@/lib/contracts.gen";
import { readLayout, saveLayout, type DiffLayout } from "@/lib/diff-layout";
import { DIFF_CHAR_LIMIT } from "@/lib/file-viewer";
import { fv } from "@/lib/file-view-text";
import type { LinkTarget } from "@/lib/markdown/pipeline";
import { useBaseline } from "@/lib/use-baseline";
import { useChunkNav } from "@/lib/use-chunk-nav";
import { cn } from "@/lib/utils";

const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false });
const SplitDiff = dynamic(() => import("./split-diff"), { ssr: false });
const MarkdownView = dynamic(() => import("@/components/markdown/markdown-view"), { ssr: false });

const WRAP_KEY = "shuzi.code.wrap.v1";
const readWrap = () => {
  try {
    return localStorage.getItem(WRAP_KEY) === "on";
  } catch {
    return false;
  }
};

type MarkdownMode = "source" | "preview" | "split";







export function FileEditor({
  spaceId,
  changeId,
  path,
  text,
  saved,
  readOnly,
  onChange,
  onSave,
  line,
  onOpenPath,
  onAddToChat,
  workbenchHref,
}: {
  spaceId: string;

  changeId: string | null;
  path: string;
  text: string;

  saved: string;
  readOnly: boolean;
  onChange: (text: string) => void;
  onSave: () => void;

  line?: number | null;

  onOpenPath?: (path: string, line?: number) => void;
  onAddToChat?: (selection: CodeSelection) => void;

  workbenchHref?: string;
}) {
  const { nav, onView } = useChunkNav();
  const view = useRef<EditorView | null>(null);
  const [wrap, setWrap] = useState(false);
  const [layout, setLayout] = useState<DiffLayout>("inline");
  const markdown = languageFor(path) === "markdown";
  const [mdMode, setMdMode] = useState<MarkdownMode>("source");
  useEffect(() => {
    setWrap(readWrap());
    setLayout(readLayout());
  }, []);
  const original = useQuery({
    queryKey: ["code", spaceId, "diff-file", changeId, path],
    enabled: !!changeId,
    queryFn: ({ signal }) =>
      api.get<CodeDiffFile>(codeApi(spaceId, `/changes/${changeId}/diff/file`, { path }), signal),
  });

  const live = original.data ? original.data.original : undefined;
  const baseline = useBaseline({ live, saved, text });

  const tooLarge =
    baseline.baseline !== null && baseline.baseline.length + text.length > DIFF_CHAR_LIMIT;
  const shownBaseline = tooLarge ? null : baseline.baseline;
  const split = layout === "split" && shownBaseline !== null;

  const handleView = useCallback(
    (created: EditorView | null) => {
      view.current = created;
      onView(created);
    },
    [onView],
  );

  const opened = useRef(false);
  useEffect(() => {
    const v = view.current;
    if (opened.current || !v) return;
    if (line) {
      opened.current = true;
      const at = v.state.doc.line(Math.max(1, Math.min(line, v.state.doc.lines)));
      v.dispatch({
        selection: EditorSelection.range(at.from, at.to),
        effects: EditorView.scrollIntoView(at.from, { y: "center" }),
      });
    } else if (shownBaseline !== null && baseline.chunks > 0) {

      const first = getChunks(v.state)?.chunks[0];
      if (!first) return;
      opened.current = true;
      v.dispatch({ effects: EditorView.scrollIntoView(first.fromB, { y: "center" }) });
    }
  }, [line, shownBaseline, baseline.chunks, nav]);

  const linkFor = (start: number, end?: number) =>
    codeFileLink(window.location.origin, path, start, end);
  const toggleWrap = () =>
    setWrap((value) => {
      try {
        localStorage.setItem(WRAP_KEY, value ? "off" : "on");
      } catch {

      }
      return !value;
    });
  const openRepo = (target: Extract<LinkTarget, { kind: "repo" }>) =>
    onOpenPath?.(target.path, target.line);

  const editor = split ? (
    <SplitDiff
      path={path}
      original={shownBaseline}
      value={text}
      readOnly={readOnly}
      label={path}
      onChange={onChange}
      onSave={onSave}
      onView={handleView}
    />
  ) : (
    <LineMenu
      path={path}
      getView={() => view.current}
      linkFor={linkFor}
      onAddToChat={onAddToChat}
      className="h-full"
    >
      <CodeEditor
        path={path}
        value={text}
        label={path}
        readOnly={readOnly}
        onChange={onChange}
        onSave={onSave}
        baseline={shownBaseline}
        onView={handleView}
        wrap={wrap}
      />
    </LineMenu>
  );
  const preview = (
    <div className="h-full w-full overflow-auto px-6 py-4" data-slot="code-markdown-preview">
      <MarkdownView text={text} path={path} onOpenRepo={openRepo} />
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="text-muted-foreground flex min-h-8 shrink-0 items-center gap-1 border-b px-2 text-xs">
        {markdown ? (
          <div className="flex items-center gap-0.5" role="group" aria-label={fv.markdownMode()}>
            {(
              [
                ["source", <FileCode2 key="i" className="size-3.5" />, fv.source()],
                ["preview", <Eye key="i" className="size-3.5" />, fv.preview()],
                ["split", <Columns2 key="i" className="size-3.5" />, fv.split()],
              ] as const
            ).map(([value, icon, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={mdMode === value ? "secondary" : "ghost"}
                aria-pressed={mdMode === value}
                data-mode-option={value}
                className={cn("h-6 text-xs", value === "split" && "hidden md:inline-flex")}
                onClick={() => setMdMode(value)}
              >
                {icon}
                {label}
              </Button>
            ))}
          </div>
        ) : null}
        <span className="flex-1" />
        {tooLarge ? <span data-slot="diff-too-large">{fv.diffTooLarge()}</span> : null}
        {workbenchHref ? (
          <Button asChild variant="ghost" size="icon-xs" title={fv.openInWorkbench()}>
            <a
              href={workbenchHref}
              aria-label={fv.openInWorkbench()}
              data-action="open-in-workbench"
            >
              <PanelRight />
            </a>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={fv.wrapLines()}
          title={fv.wrapLines()}
          aria-pressed={wrap}
          data-action="code-wrap"
          onClick={toggleWrap}
        >
          <WrapText />
        </Button>
      </div>
      {live !== undefined && !(markdown && mdMode === "preview") ? (
        <DiffBar
          mode={baseline.mode}
          onMode={baseline.setMode}
          chunks={tooLarge ? 0 : baseline.chunks}
          nav={nav}
          liveAvailable={baseline.liveAvailable}
          savedAvailable={baseline.savedAvailable}
          isNew={baseline.isNew}
          layout={layout}
          onLayout={(next) => {
            setLayout(next);
            saveLayout(next);
          }}
        />
      ) : null}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {markdown && mdMode === "preview" ? (
          preview
        ) : markdown && mdMode === "split" ? (
          <>
            <div className="min-h-0 w-1/2 border-r">{editor}</div>
            <div className="min-h-0 w-1/2">{preview}</div>
          </>
        ) : (
          <div className="min-h-0 w-full">{editor}</div>
        )}
      </div>
    </div>
  );
}
