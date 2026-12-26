"use client";

import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { linter, lintGutter } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { useAppearance } from "@/components/appearance/provider";
import { DiffBar } from "@/components/code/diff-bar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { inlineDiff } from "@/lib/code-diff";
import {
  acceptDefinitionCodeResult,
  createDefinitionCodeState,
  definitionCodeBase,
  dumpDefinitionCode,
  isDefinitionCodeDirty,
  parseDefinitionCode,
  refreshDefinitionCodeState,
  type DefinitionCodeError,
  type DefinitionCodeFormat,
  type DefinitionCodeState,
} from "@/lib/definition-code";
import { useBaseline } from "@/lib/use-baseline";
import { useChunkNav } from "@/lib/use-chunk-nav";

export type DefinitionCodeEditorProps = {
  value: object;
  state: DefinitionCodeState;
  onStateChange: Dispatch<SetStateAction<DefinitionCodeState>>;
  onApply: (value: Record<string, unknown>) => Promise<object>;
  onDirtyChange?: (dirty: boolean) => void;
  disabled?: boolean;




  live?: object | null;
};

const errorText = (error: DefinitionCodeError) =>
  translate(`common:codeEditor.${error.key}`, error.params);

const theme = EditorView.theme({
  "&": { fontSize: "13px" },
  ".cm-content": { fontFamily: "var(--font-mono)" },
  "&.cm-focused": { outline: "none" },
});


export function DefinitionCodeEditor({
  value,
  state,
  onStateChange,
  onApply,
  onDirtyChange,
  disabled = false,
  live,
}: DefinitionCodeEditorProps) {
  const { locale } = useLocale();
  const { resolvedMode } = useAppearance();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const pending = useRef(false);
  const parsed = useMemo(
    () => parseDefinitionCode(state.text, state.format),
    [state.text, state.format],
  );
  const dirty = isDefinitionCodeDirty(state);
  const valueBase = useMemo(() => definitionCodeBase(value), [value]);
  const conflict = dirty && valueBase !== state.base;

  useEffect(() => {
    onStateChange((current) => refreshDefinitionCodeState(current, value));
  }, [valueBase, value, onStateChange]);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);


  const liveText = useMemo(() => {
    if (live === undefined) return undefined;
    if (live === null) return null;
    try {
      return dumpDefinitionCode(live, state.format);
    } catch {
      return undefined;
    }
  }, [live, state.format]);
  const savedText = useMemo(() => {
    try {
      return dumpDefinitionCode(value, state.format);
    } catch {
      return null;
    }
  }, [value, state.format]);
  const diff = useBaseline({ live: liveText, saved: savedText, text: state.text });
  const { nav, onView } = useChunkNav();

  const invalid = parsed.error !== null;
  const extensions = useMemo(
    () => [
      state.format === "json" ? json() : yaml(),
      EditorView.lineWrapping,
      theme,
      EditorView.contentAttributes.of({
        "aria-label": translate("common:codeEditor.editorLabel"),
        "aria-invalid": String(invalid),
      }),
      lintGutter(),
      linter(
        (view) => {
          const result = parseDefinitionCode(view.state.doc.toString(), state.format);
          return result.error
            ? [
                {
                  from: result.error.position,
                  to: Math.min(result.error.position + 1, view.state.doc.length),
                  severity: "error" as const,
                  message: errorText(result.error),
                },
              ]
            : [];
        },
        { delay: 300 },
      ),
      inlineDiff(diff.baseline),
    ],
    [state.format, invalid, locale, diff.baseline],
  );

  async function apply() {
    if (pending.current || disabled || conflict || !dirty || !parsed.value) return;
    const submitted = state;
    pending.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const accepted = await onApply(parsed.value);

      onStateChange((current) => acceptDefinitionCodeResult(current, submitted, accepted));
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : translate("common:codeEditor.applyFailed"),
      );
    } finally {

      pending.current = false;
      setSaving(false);
    }
  }

  function changeFormat(format: DefinitionCodeFormat) {
    if (!parsed.value || disabled) return;
    try {
      const text = dumpDefinitionCode(parsed.value, format);
      onStateChange((current) => ({ ...current, format, text }));
      setSaveError("");
    } catch {
      setSaveError(translate("common:codeEditor.tooLong", { limit: 2_000_000 }));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <Tabs
          value={state.format}
          onValueChange={(format) => changeFormat(format as DefinitionCodeFormat)}
        >
          <TabsList aria-label={translate("common:codeEditor.formatLabel")}>
            <TabsTrigger value="json" disabled={disabled || invalid}>
              JSON
            </TabsTrigger>
            <TabsTrigger value="yaml" disabled={disabled || invalid}>
              YAML
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || saving || !dirty}
            onClick={() => {
              onStateChange(createDefinitionCodeState(value, state.format));
              setSaveError("");
            }}
          >
            {translate("common:codeEditor.discard")}
          </Button>
          <Button
            size="sm"
            disabled={disabled || saving || !dirty || invalid || conflict}
            onClick={() => void apply()}
          >
            {translate(saving ? "common:codeEditor.applying" : "common:codeEditor.apply")}
          </Button>
        </div>
      </div>
      {liveText !== undefined && (
        <DiffBar
          mode={diff.mode}
          onMode={diff.setMode}
          chunks={diff.chunks}
          nav={nav}
          liveAvailable={diff.liveAvailable}
          savedAvailable={diff.savedAvailable}
          isNew={diff.isNew}
        />
      )}
      {conflict && (
        <Alert variant="destructive">
          <AlertDescription>{translate("common:codeEditor.externalChange")}</AlertDescription>
        </Alert>
      )}
      {saveError && (
        <Alert variant="destructive">
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      )}
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
        <CodeMirror
          value={state.text}
          onChange={(text) => {
            onStateChange((current) => ({ ...current, text }));
            setSaveError("");
          }}
          theme={resolvedMode}
          readOnly={disabled}
          onCreateEditor={onView}
          height="100%"
          className="h-full"
          extensions={extensions}
          basicSetup={{ lineNumbers: true, foldGutter: true, autocompletion: false }}
        />
      </div>
      {parsed.error && (
        <Alert variant="destructive">
          <AlertDescription>
            {translate("common:codeEditor.errorPosition", {
              line: parsed.error.line,
              column: parsed.error.column,
            })}
            {": "}
            {errorText(parsed.error)}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export default DefinitionCodeEditor;
