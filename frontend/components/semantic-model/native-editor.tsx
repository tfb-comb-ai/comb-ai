"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { linter, lintGutter } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo } from "react";

import { useAppearance } from "@/components/appearance/provider";
import { DiffBar } from "@/components/code/diff-bar";
import { IssueList } from "@/components/semantic-model/issues-badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/animate-ui/components/radix/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { inlineDiff } from "@/lib/code-diff";
import type { SemanticModelIssue } from "@/lib/contracts.gen";
import { lintNativeText, parseNativeText, type NativeFormat } from "@/lib/semantic-text";
import type { BaselineState } from "@/lib/use-baseline";
import { useChunkNav } from "@/lib/use-chunk-nav";


const nativeLinter = linter((view) => lintNativeText(view.state.doc.toString()), { delay: 300 });

const editorTheme = [
  EditorView.theme({
    "&": { fontSize: "13px" },
    ".cm-content": { fontFamily: "var(--font-mono)" },
    "&.cm-focused": { outline: "none" },
  }),

  EditorView.contentAttributes.of({
    get "aria-label"() {
      return translate("host:m_6e077ae464a6");
    },
  }),
];





export function NativeEditor({
  text,
  format,
  dirty,
  disabled,
  issues,
  diff,
  onTextChange,
  onFormatChange,
  onApply,
  onDiscard,
}: {
  text: string;
  format: NativeFormat;
  dirty: boolean;
  disabled: boolean;
  issues: SemanticModelIssue[];

  diff?: BaselineState | null;
  onTextChange: (text: string) => void;
  onFormatChange: (f: NativeFormat) => void;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const { resolvedMode } = useAppearance();
  const parseError = useMemo(() => parseNativeText(text).error, [text]);
  const { nav, onView } = useChunkNav();
  const baseline = diff?.baseline ?? null;
  const extensions = useMemo(
    () => [
      format === "json" ? json() : yaml(),
      EditorView.lineWrapping,
      nativeLinter,
      lintGutter(),
      editorTheme,
      inlineDiff(baseline),
    ],
    [format, baseline],
  );

  const formatToggle = (
    <Tabs value={format} onValueChange={(value) => onFormatChange(value as NativeFormat)}>
      <TabsList className="h-7" aria-label={translate("host:m_85048dff1de7")}>
        {(["json", "yaml"] as const).map((value) => (
          <TabsTrigger
            key={value}
            value={value}
            disabled={disabled || !!parseError}
            className="h-6 px-2 text-xs"
          >
            {value.toUpperCase()}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-3 border-b px-3">
        {parseError ? (
          <Tooltip>
            <TooltipTrigger asChild>

              <span tabIndex={0} className="rounded-md">
                {formatToggle}
              </span>
            </TooltipTrigger>
            <TooltipContent>{translate("host:m_171955924866")}</TooltipContent>
          </Tooltip>
        ) : (
          formatToggle
        )}
        <p className="text-muted-foreground min-w-0 truncate text-xs">
          {" "}
          {translate("host:m_da0b67e30ff0")}{" "}
        </p>
      </div>

      {diff ? (
        <DiffBar
          mode={diff.mode}
          onMode={diff.setMode}
          chunks={diff.chunks}
          nav={nav}
          liveAvailable={diff.liveAvailable}
          savedAvailable={diff.savedAvailable}
          isNew={diff.isNew}
        />
      ) : null}

      {dirty ? (
        <div
          role="status"
          className="border-warning/30 bg-warning/10 flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs"
        >
          <span className="text-warning-foreground min-w-0 flex-1">
            {" "}
            {translate("host:m_710cdba4aa98")}{" "}
          </span>
          <Button size="xs" variant="outline" disabled={disabled} onClick={onDiscard}>
            {" "}
            {translate("host:m_e7f51b070eff")}{" "}
          </Button>
          <Button size="xs" disabled={disabled || !!parseError} onClick={onApply}>
            {" "}
            {translate("host:m_63c73c4730f4")}{" "}
          </Button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1">
        <CodeMirror
          theme={resolvedMode}
          value={text}
          height="100%"
          extensions={extensions}
          onChange={onTextChange}
          onCreateEditor={onView}
          readOnly={disabled}
          basicSetup={{
            lineNumbers: true,
            foldGutter: true,
            highlightActiveLine: true,
            autocompletion: false,
            bracketMatching: true,
          }}
          className="h-full text-sm"
        />
      </div>

      <section
        aria-labelledby="native-check-title"
        className="max-h-48 shrink-0 overflow-y-auto border-t px-3 py-2"
      >
        <h3 id="native-check-title" className="mb-1.5 text-xs font-medium">
          {" "}
          {translate("host:m_d746e3f928ad")}{" "}
        </h3>
        {parseError ? (
          <p className="text-destructive text-xs">
            {" "}
            {translate("host:m_af50a0fe2a50")} {parseError.line} {translate("host:m_94e3397faffa")}{" "}
            {parseError.column} {translate("host:m_bd4626a4cdd3")}
            {parseError.message}
          </p>
        ) : (
          <IssueList issues={issues} empty={translate("host:m_db4bb430787c")} />
        )}
      </section>
    </div>
  );
}
