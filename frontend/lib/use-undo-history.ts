"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { translate } from "@/i18n/runtime";

import { canRedo, canUndo, moveTo, record, start, type History } from "./undo-history";

export type UndoApi = {
  history: History<unknown>;
  undo: () => void;
  redo: () => void;

  jump: (index: number) => void;
  canUndo: boolean;
  canRedo: boolean;
};

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);








export function useUndoHistory<T>({
  value,
  apply,
  describe,
  resetKey,
  disabled = false,
  delay = 500,
  settle = 0,
}: {
  value: T;
  apply: (value: T) => void;

  describe: (before: T, after: T) => string;
  resetKey: unknown;

  disabled?: boolean;
  delay?: number;




  settle?: number;
}): UndoApi {
  const [history, setHistory] = useState<History<T>>(() =>
    start(value, translate("host:m_f16c6101d419")),
  );
  const current = useRef(history);
  const pending = useRef<{ value: T } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const applied = useRef<{ value: T } | null>(null);
  const settleUntil = useRef(0);
  const latest = useRef({ value, apply, describe, disabled, settle });
  latest.current = { value, apply, describe, disabled, settle };

  const set = (next: History<T>) => {
    current.current = next;
    setHistory(next);
  };
  const commit = useCallback(() => {
    clearTimeout(timer.current);
    const waiting = pending.current;
    pending.current = null;
    const h = current.current;
    if (!waiting) return h;
    const next = record(
      h,
      waiting.value,
      latest.current.describe(h.steps[h.index].value, waiting.value),
    );
    set(next);
    return next;
  }, []);

  const firstKey = useRef(resetKey);
  useEffect(() => {
    if (Object.is(firstKey.current, resetKey)) return;
    firstKey.current = resetKey;
    clearTimeout(timer.current);
    pending.current = null;
    applied.current = null;
    settleUntil.current = Date.now() + settle;
    set(start(latest.current.value, translate("host:m_f16c6101d419")));
  }, [resetKey, settle]);
  useEffect(() => {
    settleUntil.current = Date.now() + settle;
  }, [settle]);

  useEffect(() => {
    if (applied.current && same(applied.current.value, value)) {
      applied.current = null;
      return;
    }
    const h = current.current;
    if (same(h.steps[h.index].value, value)) {
      pending.current = null;
      return;
    }
    if (Date.now() < settleUntil.current) {
      pending.current = null;
      set({ ...h, steps: h.steps.map((s, i) => (i === h.index ? { ...s, value } : s)) });
      return;
    }
    pending.current = { value };
    clearTimeout(timer.current);
    timer.current = setTimeout(commit, delay);
  }, [value, delay, commit]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const go = useCallback(
    (to: (h: History<T>) => number) => {
      if (latest.current.disabled) return;
      const h = commit();
      const next = moveTo(h, to(h));
      if (next.index === h.index) return;
      set(next);
      applied.current = { value: next.steps[next.index].value };
      settleUntil.current = Date.now() + latest.current.settle;
      latest.current.apply(next.steps[next.index].value);
    },
    [commit],
  );
  const undo = useCallback(() => go((h) => h.index - 1), [go]);
  const redo = useCallback(() => go((h) => h.index + 1), [go]);
  const jump = useCallback((index: number) => go(() => index), [go]);

  return {
    history: history as History<unknown>,
    undo,
    redo,
    jump,
    canUndo: !disabled && canUndo(history),
    canRedo: !disabled && canRedo(history),
  };
}
