









import { request, type ResponseMeta } from "@/lib/api";
import type { PerfClientTimingReport } from "@/lib/contracts.gen";
import type { ClientTiming } from "@/lightdash/adapter";


export type QuerySource = "chart" | "dashboard" | "trial" | "explore" | "dataapp";



const ATTRIBUTION = /^[A-Za-z0-9_.:~-]{1,128}$/;

const REQUEST_ID = /^[A-Za-z0-9-]{1,36}$/;

export function perfHeaders(
  source: QuerySource,
  report?: string,
  tile?: string,
): Record<string, string> {
  const headers: Record<string, string> = { "X-Shuzi-Query-Source": source };
  if (report && ATTRIBUTION.test(report)) headers["X-Shuzi-Report"] = report;
  if (tile && ATTRIBUTION.test(tile)) headers["X-Shuzi-Tile"] = tile;
  return headers;
}


export type RecordedPage = { requestId: string; networkMs: number };






export function recordedPages(metas: ResponseMeta[]): RecordedPage[] {
  return metas.flatMap((meta) =>
    meta.perfRecorded && meta.requestId && REQUEST_ID.test(meta.requestId)
      ? [
          {
            requestId: meta.requestId,
            networkMs: Math.max(
              0,
              meta.finishedAt - meta.startedAt - (meta.serverTiming.total ?? 0),
            ),
          },
        ]
      : [],
  );
}


export function clientTimingReports(
  timing: Pick<ClientTiming, "prepareMs" | "renderMs" | "recordedPages">,
): PerfClientTimingReport[] {
  return timing.recordedPages.map((page) => ({
    request_id: page.requestId,
    timing: {
      ...(timing.prepareMs === null ? {} : { prepare_ms: Math.round(timing.prepareMs) }),
      network_ms: Math.round(page.networkMs),
      ...(timing.renderMs === null ? {} : { render_ms: Math.round(timing.renderMs) }),
    },
  }));
}






export function createClientTimingReporter(
  post: (body: PerfClientTimingReport) => Promise<unknown>,
  remember = 500,
): (timing: Parameters<typeof clientTimingReports>[0]) => void {
  const seen = new Set<string>();
  return (timing) => {

    try {
      for (const body of clientTimingReports(timing)) {
        if (seen.has(body.request_id)) continue;
        seen.add(body.request_id);
        if (seen.size > remember) seen.delete(seen.values().next().value!);
        try {
          void Promise.resolve(post(body)).catch(() => undefined);
        } catch {

        }
      }
    } catch {

    }
  };
}


export const reportClientTiming = createClientTimingReporter((body) =>
  request<void>("/perf/client-timing", { method: "POST", body }),
);
