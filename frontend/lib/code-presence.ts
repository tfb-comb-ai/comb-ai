"use client";

import { useEffect, useRef, useState } from "react";

import { api } from "./api";
import { codeApi } from "./code-repo";
import type { CodePresence, CodePresenceUser } from "./contracts.gen";
import { formatRelative } from "./format";







export type PresenceResource = { kind: string; code: string };


export function describeOthers(
  others: CodePresenceUser[] | undefined,
  now: number = Date.now(),
): { names: string[]; ago: string } | null {
  if (!others?.length) return null;
  const latest = Math.max(...others.map((other) => Date.parse(other.last_seen_at)));
  return {
    names: others.slice(0, 2).map((other) => other.user_name || other.user_id),
    ago: formatRelative(new Date(latest).toISOString(), now),
  };
}

const HEARTBEAT_MS = 30_000;

const heartbeatMs = () =>
  (typeof window !== "undefined" &&
    Number((window as unknown as { __SHUZI_PRESENCE_MS?: number }).__SHUZI_PRESENCE_MS)) ||
  HEARTBEAT_MS;





export function usePresence(
  spaceId: string,
  resource: PresenceResource | null,
  enabled: boolean,
): { others: CodePresenceUser[] } {
  const [others, setOthers] = useState<CodePresenceUser[]>([]);
  const kind = resource?.kind;
  const code = resource?.code;
  useEffect(() => {
    if (!enabled || !spaceId || !kind || !code) {
      setOthers([]);
      return;
    }
    let stopped = false;
    const send = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const result = await api.put<CodePresence>(codeApi(spaceId, "/presence"), { kind, code });
        if (!stopped) setOthers(result.others ?? []);
      } catch {
        if (!stopped) setOthers([]);
      }
    };
    void send();
    const timer = setInterval(() => void send(), heartbeatMs());
    const onVisible = () => void send();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      const query = `kind=${encodeURIComponent(kind)}&code=${encodeURIComponent(code)}`;
      void api.delete(codeApi(spaceId, `/presence?${query}`)).catch(() => undefined);
    };
  }, [spaceId, kind, code, enabled]);
  return { others };
}


export class TabRegistry {
  private readonly tabs = new Map<string, { key: string; at: number }>();

  seen(tab: string, key: string, at: number): void {
    this.tabs.set(tab, { key, at });
  }


  others(key: string, self: string, now: number, ttl = 15_000): number {
    let count = 0;
    for (const [tab, seen] of this.tabs) {
      if (tab !== self && seen.key === key && now - seen.at <= ttl) count += 1;
    }
    return count;
  }
}

const CHANNEL = "shuzi-code-presence";
const ANNOUNCE_MS = 5_000;


export function useOtherTabs(key: string | null): number {
  const [count, setCount] = useState(0);
  const self = useRef(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
  useEffect(() => {
    if (!key || typeof BroadcastChannel === "undefined") {
      setCount(0);
      return;
    }
    const registry = new TabRegistry();
    const channel = new BroadcastChannel(CHANNEL);
    const recompute = () => setCount(registry.others(key, self.current, Date.now()));
    const announce = (hello = false) => channel.postMessage({ tab: self.current, key, hello });
    channel.onmessage = (event: MessageEvent) => {
      const message = event.data as { tab?: unknown; key?: unknown; hello?: unknown } | null;
      if (!message || typeof message.tab !== "string" || typeof message.key !== "string") return;
      registry.seen(message.tab, message.key, Date.now());
      recompute();
      if (message.hello) announce();
    };
    announce(true);
    const timer = setInterval(() => {
      announce();
      recompute();
    }, ANNOUNCE_MS);
    return () => {
      clearInterval(timer);
      channel.close();
    };
  }, [key]);
  return count;
}
