"use client";





import { useSyncExternalStore } from "react";

import { NO_PREFS, parsePrefs, type Prefs } from "./library";

export const PREFS_KEY = "assistant.pagekit.prefs.v1";
const listeners = new Set<() => void>();
let cache: { raw: string | null; prefs: Prefs } | null = null;

export function readPrefs(): Prefs {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PREFS_KEY);
  } catch {
    return NO_PREFS;
  }

  if (cache?.raw !== raw) cache = { raw, prefs: parsePrefs(raw) };
  return cache.prefs;
}

export function writePrefs(next: Prefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {

  }
  listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREFS_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export const useGalleryPrefs = (): Prefs =>
  useSyncExternalStore(subscribe, readPrefs, () => NO_PREFS);
