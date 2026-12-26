





import { useEffect, useRef } from "react";

import { api } from "@/lib/api";
import type { PageStatus } from "@/lib/data-app";

const DEBOUNCE_MS = 600;
const SETTLE_MS = 8_000;

async function sha256(text: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const settled = (status: PageStatus) => !status.cards.some((c) => c.state === "loading");

export function usePageStatusReport(input: {
  sessionId: string | null | undefined;
  artifactId: string;
  version: number | undefined;
  content: string | undefined;
  status: PageStatus | null;
  enabled: boolean;
}) {
  const { sessionId, artifactId, version, content, status, enabled } = input;
  const since = useRef<number | null>(null);
  useEffect(() => {
    if (!status) since.current = null;
    if (!enabled || !sessionId || !status || !version || content === undefined) return;
    since.current ??= Date.now();
    const wait = settled(status)
      ? DEBOUNCE_MS
      : Math.max(DEBOUNCE_MS, since.current + SETTLE_MS - Date.now());
    const timer = setTimeout(() => {
      void (async () => {
        const digest = await sha256(content);
        if (!digest) return;
        await api
          .put(`/assistant/sessions/${sessionId}/artifacts/${artifactId}/status`, {
            version,
            sha256: digest,
            cards: status.cards,
            queries: status.queries,
          })
          .catch(() => undefined);
      })();
    }, wait);
    return () => clearTimeout(timer);
  }, [sessionId, artifactId, version, content, status, enabled]);
}
