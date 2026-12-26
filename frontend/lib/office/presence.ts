import { API_BASE, ApiError, api, fetchWithAuth } from "@/lib/api";
import type { OfficeFileEvent, OfficePresenceIn } from "@/lib/assistant.gen";
import type { OfficeSelection } from "@/lib/office/ai/selection";
import { ait } from "@/lib/office/ai/text";
import type { OfficeShow } from "@/components/office/editor-types";










export type OfficePerson = NonNullable<OfficeFileEvent["people"]>[number];
export type OfficePosition = NonNullable<OfficePerson["position"]>;

const BASE = "/assistant/files";

const SILENCE_MS = 35_000;

export function newClientId(): string {
  return `tab-${crypto.randomUUID()}`;
}





export function followFileEvents(
  fileId: string,
  clientId: string,
  on: { event: (event: OfficeFileEvent) => void; state: (connected: boolean) => void },
): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let wake: (() => void) | null = null;
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  const run = async () => {
    let delay = 1000;
    while (!stopped) {
      controller = new AbortController();
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        clearTimeout(watchdog);
        watchdog = setTimeout(() => controller?.abort(), SILENCE_MS);
      };
      try {
        const response = await fetchWithAuth(
          `${API_BASE}${BASE}/${fileId}/events?client=${encodeURIComponent(clientId)}`,
          { signal: controller.signal, headers: { Accept: "text/event-stream" } },
        );
        on.state(true);
        delay = 1000;
        arm();
        const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          arm();
          buffer += value;
          let end: number;
          while ((end = buffer.indexOf("\n\n")) >= 0) {
            for (const line of buffer.slice(0, end).split("\n")) {
              if (!line.startsWith("data: ")) continue;
              try {
                on.event(JSON.parse(line.slice(6)) as OfficeFileEvent);
              } catch {

              }
            }
            buffer = buffer.slice(end + 2);
          }
        }
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          stopped = true;
        }
      } finally {
        clearTimeout(watchdog);
      }
      if (stopped) break;
      on.state(false);
      await sleep(delay);
      delay = Math.min(delay * 2, 10_000);
    }
    on.state(false);
  };

  const online = () => wake?.();
  if (typeof window !== "undefined") window.addEventListener("online", online);
  void run();
  return () => {
    stopped = true;
    controller?.abort();
    wake?.();
    if (typeof window !== "undefined") window.removeEventListener("online", online);
  };
}


export function reportPosition(fileId: string, body: OfficePresenceIn): Promise<void> {
  return api.put<void>(`${BASE}/${fileId}/presence`, body).catch(() => undefined);
}


export function positionOf(sel: OfficeSelection | null): OfficePosition | null {
  if (!sel) return null;
  if (sel.format === "xlsx") {
    const range = sel.range.replace(/[^A-Za-z0-9:$]/g, "").slice(0, 40);
    return range ? { sheet: sel.sheet.slice(0, 100), range } : null;
  }
  if (sel.format === "docx") return { paragraph: sel.paragraph };
  if (sel.format === "pptx") return { page: sel.page };
  return { line: sel.line };
}


export function positionLabel(position: OfficePosition | null | undefined): string | null {
  if (!position) return null;
  if (position.range)
    return position.sheet ? `${position.sheet}!${position.range}` : position.range;
  if (position.paragraph) return ait.paragraphLabel(position.paragraph);
  if (position.page) return ait.slideLabel(position.page);
  if (position.line) return ait.lineLabel(position.line);
  return null;
}


export function showTarget(position: OfficePosition | null | undefined): OfficeShow | null {
  if (!position) return null;
  if (position.range) {
    const sheet = position.sheet ? `'${position.sheet.replace(/'/g, "''")}'!` : "";
    return { action: "select", target: { range: `${sheet}${position.range}` } };
  }
  if (position.paragraph) return { action: "scroll_to", target: { paragraph: position.paragraph } };
  if (position.page)
    return { action: "scroll_to", target: { page: position.page } as OfficeShow["target"] };
  return null;
}


export function colorOf(actorId: string, kind: string): string {
  if (kind === "assistant") return "var(--primary)";
  let hash = 0;
  for (const ch of actorId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return `var(--chart-${(hash % 5) + 1})`;
}


export function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  return /^[一-鿿]/.test(trimmed) ? trimmed.slice(-1) : trimmed[0]!.toUpperCase();
}


export function isNewer(
  event: Pick<OfficeFileEvent, "version" | "updated_at">,
  cached: { latest_version: number; updated_at: string },
): boolean {
  if (event.version == null) return false;
  if (event.version !== cached.latest_version) return event.version > cached.latest_version;
  return !!event.updated_at && Date.parse(event.updated_at) > Date.parse(cached.updated_at);
}
