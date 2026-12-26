"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import type { EditBridge } from "@/components/explorers/data-app-viewer";
import { api, ApiError } from "@/lib/api";
import type { ArtifactDetail } from "@/lib/assistant.gen";
import type { EditItem } from "@/lib/data-app";

import { annotate, applyChange, stripMarks, tagAt, type ElementChange } from "./page-source";


export const SAVE_DELAY_MS = 1500;

export type SaveState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "saved"; version: number }
  | { kind: "error"; message: string }

  | { kind: "conflict"; message: string }

  | { kind: "local" };


export function editNote(changes: string[]): string {
  const unique = [...new Set(changes.filter(Boolean))];
  const text = unique.join("、");
  return text.length > 190 ? `${text.slice(0, 189)}…` : text;
}


const unmarked = (html: string) => html.replace(/ data-sz-src="n\d+"/g, "");


const UNDO_LIMIT = 100;

const newEditId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `edit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;










export function usePageEdit({
  sessionId,
  artifactId,
  latest,
  local = false,
}: {
  sessionId: string | null;
  artifactId: string;

  local?: boolean;

  latest: { version: number; content: string } | undefined;
}) {
  const client = useQueryClient();
  const [active, setActive] = useState(false);
  const [selection, setSelection] = useState<EditItem | null>(null);
  const [source, setSource] = useState("");

  const [display, setDisplay] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const bridge = useRef<EditBridge | null>(null);
  const state = useRef({
    source: "",
    base: 0,
    editId: newEditId(),

    start: "",
    labels: [] as string[],
    dirty: false,
    timer: null as ReturnType<typeof setTimeout> | null,
    saving: false,

    failed: false,

    undo: [] as { source: string; label: string }[],
    redo: [] as { source: string; label: string }[],
  });

  const [, setSteps] = useState(0);
  const bump = () => setSteps((n) => n + 1);


  const reloads = useRef(0);
  const show = (marked: string) => {
    reloads.current += 1;
    setDisplay(`${marked}\n<!-- sz-edit-reload ${reloads.current} -->`);
  };


  const key = ["assistant", "artifact", sessionId, artifactId, false] as const;

  const flush = useCallback(async () => {
    const s = state.current;
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    if (local) return;
    if (!s.dirty || s.saving || !sessionId) return;
    s.saving = true;
    s.dirty = false;
    const content = stripMarks(s.source);
    setSave({ kind: "saving" });
    try {
      const saved = await api.put<ArtifactDetail>(
        `/assistant/sessions/${sessionId}/artifacts/${artifactId}/content`,
        { content, base_version: s.base, edit_id: s.editId, note: editNote(s.labels) },
      );
      s.base = saved.latest_version;
      client.setQueryData(key, saved);
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sessionId] });
      setSave({ kind: "saved", version: saved.latest_version });
    } catch (error) {
      if (error instanceof ApiError && error.code === "EDIT_CONFLICT")
        setSave({ kind: "conflict", message: error.message });
      else {

        s.dirty = true;
        s.failed = true;
        setSave({ kind: "error", message: error instanceof Error ? error.message : String(error) });
        if (error instanceof ApiError && error.code === "SESSION_BUSY") {
          s.failed = false;
          s.timer = setTimeout(() => void flush(), SAVE_DELAY_MS * 2);
        }
      }
    } finally {
      s.saving = false;

      if (s.dirty && !s.failed && s.timer === null)
        s.timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, artifactId, client, local]);

  const schedule = () => {
    const s = state.current;
    s.dirty = true;
    s.failed = false;
    if (s.timer) clearTimeout(s.timer);
    if (local) {
      setSave({ kind: "local" });
      return;
    }
    setSave({ kind: "pending" });
    s.timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
  };






  const resync = useCallback((from: { version: number; content: string }) => {
    const s = state.current;
    if (s.timer) clearTimeout(s.timer);
    const marked = annotate(from.content);
    Object.assign(s, {
      source: marked,
      base: from.version,
      start: marked,
      labels: [],
      dirty: false,
      timer: null,
      editId: newEditId(),
      undo: [],
      redo: [],
    });
    setSource(marked);
    setDisplay(marked);
    setSelection(null);
    setSave({ kind: "idle" });
  }, []);


  useEffect(() => {
    if (!latest || display === null) return;
    const s = state.current;

    if (latest.version <= s.base || latest.content === stripMarks(s.source)) return;
    if (s.dirty || s.saving) return;
    resync(latest);
  }, [latest, display, resync]);







  const endSession = useCallback(
    (newVersion: boolean) => {
      void flush().then(() => {
        const s = state.current;
        if (newVersion) {
          s.editId = newEditId();
          s.labels = [];
        }
        s.start = s.source;
        s.undo = [];
        s.redo = [];
        bump();
      });
    },
    [flush],
  );

  const start = () => {
    if (!latest) return;
    if (display === null) resync(latest);
    setActive(true);
  };
  const stop = () => {
    setActive(false);
    setSelection(null);
    void bridge.current?.select(null);
    endSession(true);
  };

  const leave = () => {
    stop();
    setDisplay(null);
  };


  const select = (item: EditItem | null) => {
    if (!item && selection) endSession(false);
    setSelection(item);
  };





  const refreshComputed = (src: string) =>
    setTimeout(() => {
      void bridge.current?.computed(src).then((report) => {
        if (report)
          setSelection((prev) =>
            prev && prev.src === src
              ? { ...prev, computed: report.computed, inherited: report.inherited }
              : prev,
          );
      });
    }, 150);





  const apply = (
    change: ElementChange,
    label: string,
    src = selection?.src,
    framed = false,
  ): string | null => {
    if (!src) return null;
    const s = state.current;
    let next: string;
    try {
      next = applyChange(s.source, src, change);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    if (next === s.source) return null;
    s.undo.push({ source: s.source, label });
    if (s.undo.length > UNDO_LIMIT) s.undo.shift();
    s.redo = [];
    s.source = next;
    s.labels.push(label);
    setSource(next);

    if (!framed) void bridge.current?.apply(src, change);
    if (change.remove) setSelection(null);
    else refreshComputed(src);
    schedule();
    bump();
    return null;
  };





  const step = (from: "undo" | "redo") => {
    const s = state.current;
    const entry = s[from].pop();
    if (!entry) return;
    s[from === "undo" ? "redo" : "undo"].push({ source: s.source, label: entry.label });
    const marked = annotate(stripMarks(entry.source));

    s.source = marked;
    s.labels.push(entry.label);
    setSource(marked);
    show(marked);
    setSelection(null);
    schedule();
    bump();
  };


  const text = (src: string, before: string, after: string, label: string): string | null => {
    const tag = tagAt(state.current.source, src);
    if (!tag || tag.text === null || tag.text.trim() !== before.trim()) {
      void bridge.current?.apply(src, { text: before });
      return "not-static";
    }
    return apply({ text: after }, label, src);
  };


  const reset = () => {
    const s = state.current;
    if (s.source === s.start) return;
    s.undo.push({ source: s.source, label: "reset" });
    s.redo = [];
    const marked = annotate(stripMarks(s.start));
    s.start = marked;
    s.source = marked;
    setSource(marked);
    show(marked);
    setSelection(null);
    schedule();
    bump();
  };

  const reload = () => latest && resync(latest);


  const redraw = () => {
    const s = state.current;
    const marked = annotate(stripMarks(s.source));
    s.source = marked;
    setSource(marked);
    show(marked);
    setSelection(null);
  };

  return {
    active,
    start,
    stop,
    leave,
    selection,
    select,
    source,
    display,
    save,
    apply,
    text,
    reset,
    undo: () => step("undo"),
    redo: () => step("redo"),
    canUndo: state.current.undo.length > 0,
    canRedo: state.current.redo.length > 0,

    changed: unmarked(source) !== unmarked(state.current.start),
    retry: () => {
      state.current.failed = false;
      void flush();
    },
    reload,
    redraw,

    flushNow: flush,

    content: () => stripMarks(state.current.source),
    bridge,
  };
}
