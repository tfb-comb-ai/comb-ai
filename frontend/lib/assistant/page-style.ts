"use client";






import { useSyncExternalStore } from "react";

export const PAGE_STYLE_KEY = "assistant.pagestyle.v1";
const listeners = new Set<() => void>();

export function readPageStyle(): string | null {
  try {
    const value = window.localStorage.getItem(PAGE_STYLE_KEY);

    return value && /^[a-z0-9-]{1,40}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function writePageStyle(style: string | null): void {
  try {
    if (style) window.localStorage.setItem(PAGE_STYLE_KEY, style);
    else window.localStorage.removeItem(PAGE_STYLE_KEY);
  } catch {

  }
  listeners.forEach((fn) => fn());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PAGE_STYLE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export const usePageStyle = (): string | null =>
  useSyncExternalStore(subscribe, readPageStyle, () => null);
