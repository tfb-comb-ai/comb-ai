"use client";

import { useAppearance } from "@/components/appearance/provider";
import CodeMirror from "@uiw/react-codemirror";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { EditorView } from "@codemirror/view";
import { useMemo } from "react";

import type { ExprLang } from "@/components/flow/expression-dialog";









export default function CodeArea({
  lang,
  value,
  onChange,
}: {
  lang: ExprLang;
  value: string;
  onChange: (next: string) => void;
}) {
  const { resolvedMode } = useAppearance();
  const extensions = useMemo(() => {
    const base = [
      EditorView.lineWrapping,
      EditorView.theme({
        "&": { fontSize: "13px", height: "100%" },
        ".cm-content": { fontFamily: "var(--font-mono)" },
        "&.cm-focused": { outline: "none" },
        ".cm-scroller": { overflow: "auto" },
      }),
    ];
    if (lang === "duckdb" || lang === "foreign-sql") {


      return [sql({ dialect: PostgreSQL, upperCaseKeywords: true }), ...base];
    }
    return base;
  }, [lang]);


  const multi = lang !== "jsonpath";

  return (
    <CodeMirror
      theme={resolvedMode}
      value={value}
      onChange={onChange}
      height="100%"
      className="h-full text-sm"
      basicSetup={{
        lineNumbers: multi,
        foldGutter: false,
        highlightActiveLine: multi,
        autocompletion: true,
        bracketMatching: true,
      }}
      extensions={extensions}
    />
  );
}
