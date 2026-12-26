"use client";

import { useAppearance } from "@/components/appearance/provider";
import { acceptCompletion, autocompletion } from "@codemirror/autocomplete";
import type { SqlSnippet } from "@/lib/semantic-measure-help";
import type { SqlReference } from "@/lib/semantic-members";
import { referenceCompletionSource, withReferences } from "@/lib/sql/references";
import { sql } from "@codemirror/lang-sql";
import { linter, lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref } from "react";

import { useLocale } from "@/i18n/provider";
import { sqlCompletionSource } from "@/lib/sql/completion";
import { analyzeRules } from "@/lib/sql/context";
import { cmDialect } from "@/lib/sql/dialects";
import { locateBackendError, locateRunError, syntaxIssues } from "@/lib/sql/lint";
import { planWithParser } from "@/lib/sql/parser-plan";
import {
  completeKnownTable,
  tablesProvider,
  type SqlSchemaProvider,
} from "@/lib/sql/schema-provider";
import { lexicalOptions, type SqlDialect } from "@/lib/sql/source";

export interface SqlEditorHandle {

  insertAtCursor(text: string): void;





  replaceAll(text: string): boolean;
}

export interface SqlEditorProps {
  value: string;
  onChange: (value: string) => void;

  dialect?: SqlDialect;

  provider?: SqlSchemaProvider;




  tables?: Record<string, string[]>;

  references?: SqlReference[];

  snippets?: SqlSnippet[];
  onSubmit?: () => void;
  onFormat?: () => void;




  validate?: (sql: string) => Promise<string | null>;

  runError?: string | null;
  readOnly?: boolean;
  handle?: Ref<SqlEditorHandle>;
}


const BADGE: Record<string, string> = {
  namespace: "D",
  class: "T",
  type: "V",
  property: "C",
  function: "ƒ",
  keyword: "K",

  variable: "M",
};

const badge = {
  render(completion: { type?: string }) {
    const el = document.createElement("span");
    el.className = `cm-sql-badge cm-sql-badge-${completion.type ?? "keyword"}`;
    el.textContent = BADGE[completion.type ?? "keyword"] ?? "";
    return el;
  },
  position: 20,
};

const theme = EditorView.theme({
  "&": { fontSize: "13px" },
  ".cm-content": { fontFamily: "var(--font-mono)" },
  "&.cm-focused": { outline: "none" },

  ".cm-tooltip.cm-tooltip-autocomplete": {
    background: "var(--popover, #fff)",
    color: "var(--popover-foreground, inherit)",
    border: "1px solid var(--border, #e5e7eb)",
    borderRadius: "var(--radius, 6px)",
    boxShadow: "0 8px 24px rgb(0 0 0 / 0.12)",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    maxHeight: "18rem",
  },
  ".cm-tooltip-autocomplete ul li": {
    padding: "2px 8px",
    display: "flex",
    alignItems: "center",
    gap: "6px",
  },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    background: "var(--accent, #eef2ff)",
    color: "var(--accent-foreground, inherit)",
  },
  ".cm-completionLabel": { flex: "1", minWidth: 0 },
  ".cm-completionDetail": {

    maxWidth: "16rem",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    marginLeft: "auto",
    paddingLeft: "12px",
    fontStyle: "normal",
    opacity: 0.6,
    fontSize: "11px",
  },
  ".cm-completionIcon": { display: "none" },
  ".cm-completionInfo": {
    background: "var(--popover, #fff)",
    border: "1px solid var(--border, #e5e7eb)",
    borderRadius: "var(--radius, 6px)",
    padding: "4px 8px",
    fontSize: "12px",
  },
  ".cm-sql-badge": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "16px",
    height: "16px",
    borderRadius: "4px",
    fontSize: "10px",
    fontWeight: 600,
    color: "#fff",
    flex: "none",
  },
  ".cm-sql-badge-namespace": { background: "#8b5cf6" },
  ".cm-sql-badge-class": { background: "#2563eb" },
  ".cm-sql-badge-type": { background: "#0891b2" },
  ".cm-sql-badge-property": { background: "#16a34a" },
  ".cm-sql-badge-function": { background: "#d97706" },
  ".cm-sql-badge-keyword": { background: "#6b7280" },
});







export function SqlEditor({
  value,
  onChange,
  dialect = "duckdb",
  provider,
  tables,
  references,
  snippets,
  onSubmit,
  onFormat,
  validate,
  runError,
  readOnly,
  handle,
}: SqlEditorProps) {
  const { resolvedMode } = useAppearance();
  const { locale } = useLocale();
  const ref = useRef<ReactCodeMirrorRef>(null);




  const submit = useRef(onSubmit);
  const format = useRef(onFormat);
  const check = useRef(validate);
  const parserLocale = useRef<"zh_CN" | "en_US">("zh_CN");
  useLayoutEffect(() => {
    submit.current = onSubmit;
    format.current = onFormat;
    check.current = validate;
    parserLocale.current = locale.startsWith("zh") ? "zh_CN" : "en_US";
  });
  const hasValidate = Boolean(validate);


  const tablesKey = JSON.stringify(tables ?? {});
  const referencesKey = JSON.stringify([references ?? [], snippets ?? []]);
  const { activeProvider, embeddedNames } = useMemo(() => {
    if (provider) return { activeProvider: provider, embeddedNames: null };
    const known: Record<string, string[]> = JSON.parse(tablesKey);
    return { activeProvider: tablesProvider(known), embeddedNames: Object.keys(known) };
  }, [provider, tablesKey]);
  useImperativeHandle(
    handle,
    () => ({
      insertAtCursor(text: string) {
        const view = ref.current?.view;
        if (!view) return;
        view.dispatch(view.state.replaceSelection(text));
        view.focus();
      },
      replaceAll(text: string) {
        const view = ref.current?.view;
        if (!view) return false;
        const doc = view.state.doc.toString();


        if (doc !== text)
          view.dispatch({
            changes: { from: 0, to: doc.length, insert: text },
            userEvent: "input.replace",
          });
        return true;
      },
    }),
    [],
  );


  useEffect(() => {
    const view = ref.current?.view;
    if (!view || !runError) return;
    const at = locateRunError(view.state.doc.toString(), runError, dialect);
    if (!at) return;
    view.dispatch(
      setDiagnostics(view.state, [{ ...at, severity: "error", message: runError, source: "SQL" }]),
    );
  }, [runError, dialect]);

  const extensions = useMemo(() => {
    const options = lexicalOptions(dialect);
    return [

      sql({ dialect: cmDialect(dialect), upperCaseKeywords: true }),
      autocompletion({
        override: [


          withReferences(
            referenceCompletionSource(
              ...(JSON.parse(referencesKey) as [SqlReference[], SqlSnippet[]]),
            ),
            sqlCompletionSource({
              provider: activeProvider,
              dialect,
              planner: async (text, offset) => {
                const plan =
                  (await planWithParser(dialect, text, offset, options)) ??
                  analyzeRules(text, offset, options);

                return embeddedNames
                  ? completeKnownTable(plan, text, offset, embeddedNames, options)
                  : plan;
              },
            }),
          ),
        ],
        icons: false,
        addToOptions: [badge],
        maxRenderedOptions: 80,
      }),

      ...(hasValidate || dialect !== "duckdb"
        ? [
            linter(
              async (view): Promise<Diagnostic[]> => {
                const text = view.state.doc.toString();
                if (!text.trim()) return [];


                const hints: Diagnostic[] = (
                  await syntaxIssues(dialect, text, parserLocale.current)
                ).map((issue) => ({ ...issue, severity: "warning", source: "SQL" }));
                if (hints.length || !check.current) return hints;
                try {
                  const error = await check.current(text);
                  return error
                    ? [
                        {
                          ...locateBackendError(text, error, dialect),
                          message: error,
                          severity: "error",
                          source: "SQL",
                        },
                      ]
                    : [];
                } catch {

                  return [];
                }
              },
              { delay: 800 },
            ),
            lintGutter(),
          ]
        : []),
      EditorView.lineWrapping,



      Prec.highest(
        keymap.of([

          { key: "Tab", run: acceptCompletion },
          {
            key: "Mod-Enter",
            preventDefault: true,
            run: () => {
              submit.current?.();
              return true;
            },
          },
          {
            key: "Shift-Alt-f",
            preventDefault: true,
            run: () => {
              format.current?.();
              return true;
            },
          },
          {

            any: (_view, event) => {
              if (
                event.code !== "KeyF" ||
                !event.shiftKey ||
                !event.altKey ||
                event.ctrlKey ||
                event.metaKey
              )
                return false;
              event.preventDefault();
              format.current?.();
              return true;
            },
          },
        ]),
      ),
      theme,
    ];
  }, [dialect, activeProvider, embeddedNames, hasValidate, referencesKey]);

  return (
    <CodeMirror
      ref={ref}
      theme={resolvedMode}
      value={value}
      height="100%"
      extensions={extensions}
      onChange={onChange}
      readOnly={readOnly}
      basicSetup={{
        lineNumbers: true,
        foldGutter: false,
        highlightActiveLine: true,
        autocompletion: false,
        bracketMatching: true,
      }}
      className="h-full text-sm"
    />
  );
}

export default SqlEditor;
