"use client";

import { goToNextChunk, goToPreviousChunk, MergeView } from "@codemirror/merge";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "@uiw/react-codemirror";
import { useEffect, useRef } from "react";

import { languageExtension } from "@/components/code/languages";
import { schemeTheme } from "@/lib/code-theme";






export default function SplitDiff({
  path,
  original,
  value,
  readOnly,
  label,
  onChange,
  onSave,
  onView,
}: {
  path: string;
  original: string;
  value: string;
  readOnly: boolean;
  label: string;
  onChange?: (text: string) => void;
  onSave?: () => void;
  onView?: (view: EditorView | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const merge = useRef<MergeView | null>(null);
  const callbacks = useRef({ onChange, onSave, onView });
  useEffect(() => {
    callbacks.current = { onChange, onSave, onView };
  }, [onChange, onSave, onView]);

  useEffect(() => {
    if (!host.current) return;
    const common = [
      basicSetup({ foldGutter: false, autocompletion: false }),
      languageExtension(path),
      schemeTheme,
    ];
    const view = new MergeView({
      parent: host.current,
      collapseUnchanged: { margin: 3, minSize: 6 },
      gutter: true,
      a: {
        doc: original,
        extensions: [
          ...common,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({ "aria-label": `${label} (base)` }),
        ],
      },
      b: {
        doc: value,
        extensions: [
          ...common,
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({ "aria-label": label }),
          Prec.highest(
            keymap.of([
              { key: "F7", run: goToNextChunk },
              { key: "Shift-F7", run: goToPreviousChunk },
              {
                key: "Mod-s",
                preventDefault: true,
                run: () => {
                  callbacks.current.onSave?.();
                  return true;
                },
              },
            ]),
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange?.(update.state.doc.toString());
          }),
        ],
      },
    });
    merge.current = view;
    callbacks.current.onView?.(view.b);
    return () => {
      callbacks.current.onView?.(null);
      view.destroy();
      merge.current = null;
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, original, readOnly, label]);


  useEffect(() => {
    const b = merge.current?.b;
    if (!b || b.state.doc.toString() === value) return;
    b.dispatch({ changes: { from: 0, to: b.state.doc.length, insert: value } });
  }, [value]);

  return (
    <div
      ref={host}
      data-slot="split-diff"
      className="h-full min-h-0 overflow-auto [&_.cm-mergeView]:min-h-full"
    />
  );
}
