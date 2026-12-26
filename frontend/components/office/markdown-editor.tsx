"use client";

import type { EditorView } from "@codemirror/view";
import { Columns2, Eye, FileCode2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useImperativeHandle, useRef, useState } from "react";

import { MarkdownView } from "@/components/markdown/markdown-view";
import type { OfficeEditorProps } from "@/components/office/editor-types";
import { Button } from "@/components/ui/button";
import { fv } from "@/lib/file-view-text";
import { selectionLines } from "@/lib/markdown/preview-selection";
import { cn } from "@/lib/utils";

const CodeEditor = dynamic(() => import("@/components/code/code-editor"), { ssr: false });

type Mode = "source" | "preview" | "split";





export default function MarkdownEditor(props: OfficeEditorProps) {
  const [text, setText] = useState(() => new TextDecoder().decode(props.bytes ?? new Uint8Array()));
  const textRef = useRef(text);
  textRef.current = text;
  const view = useRef<EditorView | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>(props.readOnly ? "preview" : "split");
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    latest.current.onReady({ dropped: [], warnings: [] });
  }, []);

  useImperativeHandle(props.handle, () => ({
    save: async () => ({
      bytes: new TextEncoder().encode(textRef.current),
      savedAs: "patch",
      report: { dropped: [], warnings: [] },
    }),
    printHtml: (title: string) =>
      `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title></head>` +
      `<body>${preview.current?.innerHTML ?? `<pre>${escape(textRef.current)}</pre>`}</body></html>`,
    selection: () => {
      const v = view.current;
      if (v && !v.state.selection.main.empty) {
        const { from, to } = v.state.selection.main;
        const line = v.state.doc.lineAt(from).number;
        const lineEnd = v.state.doc.lineAt(to).number;
        return { format: "md", line, lineEnd, text: v.state.sliceDoc(from, to) };
      }

      const lines = selectionLines(window.getSelection(), preview.current);
      if (!lines) return null;
      const text = textRef.current
        .split("\n")
        .slice(lines[0] - 1, lines[1])
        .join("\n");
      return { format: "md", line: lines[0], lineEnd: lines[1], text };
    },
  }));

  const source = (
    <CodeEditor
      path="file.md"
      label={props.name}
      value={text}
      readOnly={props.readOnly}
      wrap
      onView={(v) => (view.current = v)}
      onChange={(value) => {
        if (value === textRef.current) return;
        setText(value);
        latest.current.onChange();
      }}
    />
  );
  const rendered = (
    <div ref={preview} className="min-h-0 flex-1 overflow-auto px-6 py-4" data-slot="md-preview">
      <MarkdownView text={text} />
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-slot="office-markdown" data-mode={mode}>
      <div className="flex items-center gap-0.5 border-b px-2 py-1" role="group">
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
            variant={mode === value ? "secondary" : "ghost"}
            aria-pressed={mode === value}
            data-mode-option={value}
            className={cn("h-7 text-xs", value === "split" && "hidden md:inline-flex")}
            onClick={() => setMode(value)}
          >
            {icon}
            {label}
          </Button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
        {mode === "preview" ? (
          rendered
        ) : mode === "source" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-auto">{source}</div>
        ) : (
          <>
            <div className="flex min-h-0 w-1/2 flex-col overflow-auto border-r">{source}</div>
            <div className="flex min-h-0 w-1/2 flex-col">{rendered}</div>
          </>
        )}
      </div>
    </div>
  );
}

const escape = (value: string) =>
  value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
