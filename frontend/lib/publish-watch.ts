import { useSyncExternalStore } from "react";








export type WatchedPublication = {
  spaceId: string;
  changeId: string;

  title: string;

  href: string;
  at: number;

  failed?: string;
};

const KEY = "shuzi.publishing.v1";
const DAY = 24 * 60 * 60 * 1000;
const listeners = new Set<() => void>();
let cached: { raw: string | null; list: WatchedPublication[] } = { raw: null, list: [] };

function load(): WatchedPublication[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (raw === cached.raw) return cached.list;
  let list: WatchedPublication[] = [];
  try {
    const parsed = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed))
      list = parsed.filter(
        (item): item is WatchedPublication =>
          !!item && typeof item.changeId === "string" && Date.now() - Number(item.at) < DAY,
      );
  } catch {
    list = [];
  }
  cached = { raw, list };
  return list;
}

function save(list: WatchedPublication[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {

  }
  for (const notify of listeners) notify();
}

export function watchPublication(item: Omit<WatchedPublication, "at" | "failed">) {
  save([...load().filter((x) => x.changeId !== item.changeId), { ...item, at: Date.now() }]);
}


export function settlePublication(changeId: string, failed?: string) {
  const rest = load().filter((x) => x.changeId !== changeId);
  const item = load().find((x) => x.changeId === changeId);
  save(failed && item ? [...rest, { ...item, failed, at: Date.now() }] : rest);
}

export function dismissPublication(changeId: string) {
  save(load().filter((x) => x.changeId !== changeId));
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  const onStorage = (event: StorageEvent) => event.key === KEY && notify();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

const EMPTY: WatchedPublication[] = [];

export function useWatchedPublications(): WatchedPublication[] {
  return useSyncExternalStore(subscribe, load, () => EMPTY);
}
