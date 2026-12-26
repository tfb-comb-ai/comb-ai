import { useSyncExternalStore } from "react";
import type { PageRequest } from "./page-copy";

import type { ChatContextItem } from "@/lib/assistant.gen";


export const MIN_WIDTH = 320;
export const MAX_WIDTH = 720;
export const DEFAULT_WIDTH = 400;

export const clampWidth = (width: number) =>
  Number.isFinite(width)
    ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)))
    : DEFAULT_WIDTH;

type Persisted = { open: boolean; width: number };


export type AskRequest = { item: ChatContextItem; suggestions: string[]; page?: PageRequest };
export type PendingAsk = AskRequest & { nonce: number };

export type DockState = Persisted & {
  generating: boolean;
  ask: PendingAsk | null;

  sessionId: string | null;
};

export function parseDock(raw: string | null): Persisted {
  try {
    const parsed = JSON.parse(raw ?? "") as Partial<Persisted>;
    return {
      open: parsed.open === true,
      width: typeof parsed.width === "number" ? clampWidth(parsed.width) : DEFAULT_WIDTH,
    };
  } catch {
    return { open: false, width: DEFAULT_WIDTH };
  }
}

const STORAGE_KEY = "shuzi.assistant.dock";
const listeners = new Set<() => void>();
let state: DockState | null = null;

function read(): DockState {
  if (state) return state;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {

  }
  state = { ...parseDock(raw), generating: false, ask: null, sessionId: null };
  return state;
}

function write(patch: Partial<DockState>) {
  const next = { ...read(), ...patch };
  if (
    next.open === state?.open &&
    next.width === state.width &&
    next.generating === state.generating &&
    next.ask === state.ask &&
    next.sessionId === state.sessionId
  )
    return;
  state = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ open: next.open, width: next.width }));
  } catch {

  }
  listeners.forEach((fn) => fn());
}

let askNonce = 0;

export const dock = {
  toggle: () => write({ open: !read().open }),
  setOpen: (open: boolean) => write({ open }),
  setWidth: (width: number) => write({ width: clampWidth(width) }),
  setGenerating: (generating: boolean) => write({ generating }),
  setSession: (sessionId: string | null) => write({ sessionId }),

  ask: (request: AskRequest) => write({ open: true, ask: { ...request, nonce: (askNonce += 1) } }),
  clearAsk: () => write({ ask: null }),
};


export const getDockState = () => read();

const SERVER: DockState = {
  open: false,
  width: DEFAULT_WIDTH,
  generating: false,
  ask: null,
  sessionId: null,
};
export const useDock = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    read,
    () => SERVER,
  );
