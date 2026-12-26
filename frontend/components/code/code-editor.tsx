"use client";

import { goToNextChunk, goToPreviousChunk, unifiedMergeView } from "@codemirror/merge";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef } from "react";

import { languageExtension } from "@/components/code/languages";
import { schemeTheme } from "@/lib/code-theme";
import { inlineDiff } from "@/lib/code-diff";

export type CodeEditorProps = {
  path: string;
  value: string;
  label: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
  onSave?: () => void;




  baseline?: string | null;

  onView?: (view: EditorView | null) => void;

  wrap?: boolean;
};


export default function CodeEditor({
  path,
  value,
  label,
  readOnly,
  onChange,
  onSave,
  baseline,
  onView,
  wrap = false,
}: CodeEditorProps) {
  const save = useRef(onSave);
  useEffect(() => {
    save.current = onSave;
  }, [onSave]);
  const extensions = useMemo(
    () => [
      languageExtension(path),
      schemeTheme,
      EditorView.contentAttributes.of({ "aria-label": label }),
      wrap ? EditorView.lineWrapping : [],
      EditorState.readOnly.of(!!readOnly),
      EditorView.editable.of(!readOnly),

      Prec.highest(
        keymap.of([

          { key: "F7", run: goToNextChunk },
          { key: "Shift-F7", run: goToPreviousChunk },
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              save.current?.();
              return true;
            },
          },
        ]),
      ),
      inlineDiff(baseline ?? null),
    ],
    [path, label, readOnly, baseline, wrap],
  );
  return (
    <CodeMirror
      value={value}
      height="100%"
      className="h-full min-h-0"
      theme="none"
      extensions={extensions}
      onChange={onChange}
      onCreateEditor={(view) => onView?.(view)}
      basicSetup={{ lineNumbers: true, foldGutter: true, autocompletion: false }}
    />
  );
}


export function CodeDiff({
  path,
  original,
  modified,
  label,
  maxHeight,
}: {
  path: string;
  original: string;
  modified: string;
  label: string;

  maxHeight?: string;
}) {
  const extensions = useMemo(
    () => [
      languageExtension(path),
      schemeTheme,
      EditorView.contentAttributes.of({ "aria-label": label }),
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      unifiedMergeView({
        original,
        mergeControls: false,
        collapseUnchanged: { margin: 3, minSize: 6 },
      }),
    ],
    [path, original, label],
  );
  return (
    <CodeMirror
      value={modified}
      height={maxHeight ? undefined : "100%"}
      maxHeight={maxHeight}
      className={maxHeight ? undefined : "h-full min-h-0"}
      theme="none"
      extensions={extensions}
      basicSetup={{ lineNumbers: true, foldGutter: false, autocompletion: false }}
    />
  );
}
