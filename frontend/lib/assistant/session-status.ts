import { useSyncExternalStore } from "react";





export type Seen = Record<string, string>;
type Stamped = { id: string; last_message_at: string };

export function isUnread(session: Stamped, seen: Seen, viewing: string | null): boolean {
  if (session.id === viewing) return false;
  const at = seen[session.id];

  return at !== undefined && Date.parse(session.last_message_at) > Date.parse(at);
}


export function withSeen(seen: Seen, sessions: Stamped[], viewing: string | null): Seen {
  let next: Seen | null = null;
  for (const session of sessions) {
    const at = seen[session.id];
    const update =
      at === undefined ||
      (session.id === viewing && Date.parse(session.last_message_at) > Date.parse(at));
    if (!update) continue;
    next ??= { ...seen };
    next[session.id] = session.last_message_at;
  }
  return next ?? seen;
}


const STORAGE_KEY = "shuzi.assistant.seen";
const listeners = new Set<() => void>();
let cache: Seen | null = null;

function read(): Seen {
  if (cache) return cache;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Seen) : {};
  } catch {
    cache = {};
  }
  return cache;
}

export function recordSeen(sessions: Stamped[], viewing: string | null) {
  const current = read();
  const next = withSeen(current, sessions, viewing);
  if (next === current) return;
  cache = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {

  }
  listeners.forEach((fn) => fn());
}

if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    cache = null;
    listeners.forEach((fn) => fn());
  });

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const useSeen = () => useSyncExternalStore(subscribe, read, () => ({}) as Seen);


let live: ReadonlySet<string> = new Set();
const liveListeners = new Set<() => void>();
export function setLive(sessionId: string, on: boolean) {
  if (live.has(sessionId) === on) return;
  const next = new Set(live);
  if (on) next.add(sessionId);
  else next.delete(sessionId);
  live = next;
  liveListeners.forEach((fn) => fn());
}
const subscribeLive = (fn: () => void) => {
  liveListeners.add(fn);
  return () => void liveListeners.delete(fn);
};
const EMPTY: ReadonlySet<string> = new Set();
export const useLive = () =>
  useSyncExternalStore(
    subscribeLive,
    () => live,
    () => EMPTY,
  );
