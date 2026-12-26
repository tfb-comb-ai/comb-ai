"use client";
import { autocompletion } from "@codemirror/autocomplete";
import { yaml } from "@codemirror/lang-yaml";
import { linter, lintGutter } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo } from "react";

import { useAppearance } from "@/components/appearance/provider";
import type { HelpLanguage, SqlSnippet } from "@/lib/semantic-measure-help";
import { memberYamlCompletionSource } from "@/lib/semantic-member-code";
import type { MemberKind, SqlReference } from "@/lib/semantic-members";
import { lintYamlText } from "@/lib/semantic-text";

const yamlLinter = linter((view) => lintYamlText(view.state.doc.toString()), { delay: 300 });





export function MemberCodeEditor({
  text,
  kind,
  language,
  references,
  snippets,
  label,
  readOnly,
  onChange,
}: {
  text: string;
  kind: MemberKind;
  language: HelpLanguage;
  references: SqlReference[];
  snippets: SqlSnippet[];
  label: string;
  readOnly: boolean;
  onChange: (text: string) => void;
}) {
  const { resolvedMode } = useAppearance();

  const key = JSON.stringify([kind, language, references, snippets]);
  const extensions = useMemo(() => {
    const [k, l, r, s] = JSON.parse(key) as [
      MemberKind,
      HelpLanguage,
      SqlReference[],
      SqlSnippet[],
    ];
    return [
      yaml(),
      autocompletion({
        override: [
          memberYamlCompletionSource({ kind: k, language: l, references: r, snippets: s }),
        ],
        icons: false,
      }),
      yamlLinter,
      lintGutter(),
      EditorView.lineWrapping,
      EditorView.theme({
        "&": { fontSize: "12px" },
        ".cm-content": { fontFamily: "var(--font-mono)" },
        "&.cm-focused": { outline: "none" },
      }),
      EditorView.contentAttributes.of({ "aria-label": label }),
    ];
  }, [key, label]);
  return (
    <CodeMirror
      value={text}
      height="100%"
      className="h-full"
      theme={resolvedMode}
      extensions={extensions}
      readOnly={readOnly}
      basicSetup={{ autocompletion: false }}
      onChange={onChange}
    />
  );
}
