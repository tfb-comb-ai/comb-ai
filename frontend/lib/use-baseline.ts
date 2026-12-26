"use client";










import { useDeferredValue, useEffect, useMemo, useState } from "react";

import { changedChunks, type DiffMode } from "./code-diff";

export type DiffPref = "on" | "off";

const PREF_KEY = "shuzi.diff.v1";

type PrefStorage = Pick<Storage, "getItem" | "setItem">;

const browserStorage = (): PrefStorage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};


export function readPref(storage: PrefStorage | null = browserStorage()): DiffPref | null {
  try {
    const value = storage?.getItem(PREF_KEY);
    return value === "on" || value === "off" ? value : null;
  } catch {
    return null;
  }
}

export function savePref(pref: DiffPref, storage: PrefStorage | null = browserStorage()): void {
  try {
    storage?.setItem(PREF_KEY, pref);
  } catch {

  }
}

export const prefOf = (mode: DiffMode): DiffPref => (mode === "off" ? "off" : "on");


export function autoMode(live: string | null | undefined, text: string): DiffMode {
  return typeof live === "string" && live !== text ? "live" : "off";
}


export function effectiveMode(args: {
  userMode: DiffMode | null;
  pref: DiffPref | null;
  auto: DiffMode;
  live: string | null | undefined;
  saved: string | null;
}): DiffMode {
  const { userMode, pref, auto, live, saved } = args;
  const hasLive = typeof live === "string";
  const choice: DiffMode = userMode ?? (pref === "off" ? "off" : pref === "on" ? "live" : auto);
  if (choice === "saved") return saved !== null ? "saved" : hasLive ? "live" : "off";
  if (choice === "live") return hasLive ? "live" : "off";
  return "off";
}


export function baselineFor(
  mode: DiffMode,
  live: string | null | undefined,
  saved: string | null,
): string | null {
  if (mode === "live") return typeof live === "string" ? live : null;
  if (mode === "saved") return saved;
  return null;
}

export type BaselineState = {
  mode: DiffMode;
  setMode: (mode: DiffMode) => void;

  baseline: string | null;

  chunks: number;

  liveAvailable: boolean;

  savedAvailable: boolean;

  isNew: boolean;
};

export function useBaseline({
  live,
  saved,
  text,
  ready = true,
}: {

  live: string | null | undefined;

  saved: string | null;

  text: string;

  ready?: boolean;
}): BaselineState {
  const [pref, setPref] = useState<DiffPref | null>(() => readPref());
  const [userMode, setUserMode] = useState<DiffMode | null>(null);
  const [auto, setAuto] = useState<DiffMode | null>(null);
  useEffect(() => {
    if (auto === null && ready && live !== undefined) setAuto(autoMode(live, text));
  }, [auto, ready, live, text]);

  const savedAvailable = saved !== null && saved !== text;
  const comparable = savedAvailable ? saved : null;
  const mode = effectiveMode({ userMode, pref, auto: auto ?? "off", live, saved: comparable });
  const baseline = baselineFor(mode, live, comparable);
  const deferred = useDeferredValue(text);
  const chunks = useMemo(
    () => (baseline === null ? 0 : changedChunks(baseline, deferred)),
    [baseline, deferred],
  );
  return {
    mode,
    setMode: (next) => {
      setUserMode(next);
      setPref(prefOf(next));
      savePref(prefOf(next));
    },
    baseline,
    chunks,
    liveAvailable: typeof live === "string",
    savedAvailable,
    isNew: live === null,
  };
}
