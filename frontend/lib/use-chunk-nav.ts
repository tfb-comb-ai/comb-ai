"use client";







import { goToNextChunk, goToPreviousChunk } from "@codemirror/merge";
import type { EditorView } from "@codemirror/view";
import { useCallback, useMemo, useRef, useState } from "react";

export type ChunkNav = { next: () => void; prev: () => void };

export function useChunkNav(): { nav: ChunkNav | null; onView: (view: EditorView | null) => void } {
  const ref = useRef<EditorView | null>(null);
  const [ready, setReady] = useState(false);
  const onView = useCallback((view: EditorView | null) => {
    ref.current = view;
    setReady(view !== null);
  }, []);
  const nav = useMemo<ChunkNav | null>(() => {
    if (!ready) return null;
    const run = (command: typeof goToNextChunk) => {
      const view = ref.current;
      if (view) command({ state: view.state, dispatch: view.dispatch });
    };
    return { next: () => run(goToNextChunk), prev: () => run(goToPreviousChunk) };
  }, [ready]);
  return { nav, onView };
}
