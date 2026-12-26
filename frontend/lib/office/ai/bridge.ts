









import { useEffect, useRef } from "react";

import { api } from "@/lib/api";
import type { OfficeBridgeCommand, OfficeBridgePollOut } from "@/lib/assistant.gen";

const BASE = "/assistant/sessions";
const RETRY_MS = 5_000;


export type BridgeRun = (command: OfficeBridgeCommand) => void | string | Promise<void | string>;

export function newTabId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  return `tab-${random.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 64);
}


export async function handleCommand(
  path: string,
  tabId: string,
  command: OfficeBridgeCommand,
  run: BridgeRun,
  now: () => number = Date.now,
): Promise<boolean> {
  if (Date.parse(command.expires_at) <= now()) return false;
  try {
    await api.post(`${path}/commands/${command.id}/claim`, { tab_id: tabId });
  } catch {
    return false;
  }
  let ok = true;
  let message = "";
  try {
    message = String((await run(command)) ?? "").slice(0, 300);
  } catch (error) {
    ok = false;
    message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
  }
  await api
    .post(`${path}/commands/${command.id}/result`, { tab_id: tabId, ok, message })
    .catch(() => undefined);
  return true;
}





export function useOfficeBridge(opts: {
  sessionId: string | null;
  artifactId: string;
  enabled: boolean;
  run: BridgeRun;
  onVersion?: (version: number) => void;
}): void {
  const latest = useRef(opts);
  latest.current = opts;
  const { sessionId, artifactId, enabled } = opts;
  useEffect(() => {
    if (!enabled || !sessionId) return;
    const path = `${BASE}/${sessionId}/office/${artifactId}/bridge`;
    const tabId = newTabId();
    const controller = new AbortController();
    let stopped = false;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    void (async () => {
      while (!stopped) {
        try {
          const out = await api.post<OfficeBridgePollOut>(
            `${path}/poll?wait=20`,
            { tab_id: tabId },
            controller.signal,
          );
          if (stopped) return;
          latest.current.onVersion?.(out.latest_version);
          for (const command of out.commands)
            await handleCommand(path, tabId, command, (c) => latest.current.run(c));
        } catch {
          if (stopped) return;
          await sleep(RETRY_MS);
        }
      }
    })();
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [enabled, sessionId, artifactId]);
}
