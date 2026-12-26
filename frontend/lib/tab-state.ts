"use client";

import { useCallback, useState, useSyncExternalStore } from "react";





















const buckets = new Map<string, Map<string, unknown>>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function readTabState(path: string, key: string): unknown {
  return buckets.get(path)?.get(key);
}

export function writeTabState(path: string, key: string, value: unknown): void {
  let bucket = buckets.get(path);
  if (!bucket) buckets.set(path, (bucket = new Map()));
  bucket.set(key, value);
  listeners.forEach((listener) => listener());
}


export function dropTabState(path: string): void {
  buckets.delete(path);
}


export function keepOnlyTabs(paths: string[]): void {
  const alive = new Set(paths);
  for (const path of [...buckets.keys()]) if (!alive.has(path)) buckets.delete(path);
}







export function useTabState<T>(
  path: string,
  key: string,
  initial: T | (() => T),
): [T, (next: T | ((previous: T) => T)) => void] {
  const [cell] = useState(() => {
    let bucket = buckets.get(path);
    if (!bucket) buckets.set(path, (bucket = new Map()));
    if (!bucket.has(key))
      bucket.set(key, typeof initial === "function" ? (initial as () => T)() : initial);
    return { path, key, bucket };
  });
  const snapshot = useCallback(() => cell.bucket.get(cell.key) as T, [cell]);
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  const set = useCallback(
    (next: T | ((previous: T) => T)) => {

      if (buckets.get(cell.path) !== cell.bucket) return;
      const previous = snapshot();
      const resolved = typeof next === "function" ? (next as (previous: T) => T)(previous) : next;

      writeTabState(cell.path, cell.key, resolved);
    },
    [cell, snapshot],
  );
  return [value, set];
}
