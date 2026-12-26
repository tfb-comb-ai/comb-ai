






import { useSyncExternalStore } from "react";
import { translate } from "@/i18n/runtime";
import type { ResponseMeta } from "@/lib/api";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { perfHeaders, recordedPages, type RecordedPage } from "@/lib/perf/monitor-api";
import { chartLabelOf, dashboardNameOf, lastChartQuery } from "./ask-ai";

export type ClientTiming = {

  prepareMs: number | null;


  networkMs: number | null;

  renderMs: number | null;

  serverMs: Record<string, number>;
  requestIds: string[];

  recordedPages: RecordedPage[];
  bytes: number;
  rows: number;

  at: number;
};


export type TimingKey = {
  chartUuid?: string;
  dashboardUuid?: string;
  explore?: true;
  draft?: boolean;
};


export function clientTiming(
  prepareMs: number,
  metas: ResponseMeta[],
  rows: number,
): ClientTiming | undefined {
  if (!metas.length) return undefined;
  const serverMs: Record<string, number> = {};
  let networkMs = 0;
  for (const m of metas) {
    for (const [name, ms] of Object.entries(m.serverTiming))
      serverMs[name] = (serverMs[name] ?? 0) + ms;
    networkMs += Math.max(0, m.finishedAt - m.startedAt - (m.serverTiming.total ?? 0));
  }
  return {
    prepareMs,
    networkMs,
    renderMs: null,
    serverMs,
    requestIds: metas.flatMap((m) => (m.requestId ? [m.requestId] : [])),
    recordedPages: recordedPages(metas),
    bytes: metas.reduce((sum, m) => sum + m.bytes, 0),
    rows,
    at: Date.now(),
  };
}







export function perfHeadersFor(key: TimingKey | undefined): Record<string, string> {
  if (!key) return {};
  if (key.explore) return perfHeaders(key.draft ? "trial" : "explore");
  if (key.dashboardUuid) return perfHeaders("dashboard", key.dashboardUuid, key.chartUuid);
  return perfHeaders("chart", key.chartUuid);
}

const MAX_KEYS = 200;

type Recorded = { chartUuid: string; dashboardUuid?: string; timing: ClientTiming };

const recorded = new Map<string, Recorded>();
const dashboardKey = (chartUuid: string, dashboardUuid: string) => `${chartUuid}@${dashboardUuid}`;
let explore: ClientTiming | undefined;
let draftExplore: ClientTiming | undefined;

function put(key: string, value: Recorded) {
  recorded.delete(key);
  recorded.set(key, value);
  while (recorded.size > MAX_KEYS) recorded.delete(recorded.keys().next().value as string);
}

export function recordQueryTiming(key: TimingKey, timing: ClientTiming): void {
  if (key.explore) {
    if (key.draft) draftExplore = timing;
    else explore = timing;
  }
  if (!key.chartUuid) return;
  put(key.chartUuid, { chartUuid: key.chartUuid, timing });
  if (key.dashboardUuid)
    put(dashboardKey(key.chartUuid, key.dashboardUuid), {
      chartUuid: key.chartUuid,
      dashboardUuid: key.dashboardUuid,
      timing,
    });
}


export function lastQueryTiming(
  chartUuid: string,
  dashboardUuid?: string,
): ClientTiming | undefined {
  return (
    (dashboardUuid ? recorded.get(dashboardKey(chartUuid, dashboardUuid))?.timing : undefined) ??
    recorded.get(chartUuid)?.timing
  );
}


export const lastExploreTiming = (draft = false): ClientTiming | undefined =>
  draft ? draftExplore : explore;


export function dashboardTimings(
  dashboardUuid: string,
): { chartUuid: string; label: string; timing: ClientTiming }[] {
  return [...recorded.values()]
    .filter((r) => r.dashboardUuid === dashboardUuid)
    .map(({ chartUuid, timing }) => ({
      chartUuid,
      label: chartLabelOf(chartUuid, dashboardUuid) ?? "",
      timing,
    }));
}


export const perfLabel = (): string => translate("host:m_8b8136b3bc7e");


export type DashboardTile = { chartUuid: string; label: string; timing: ClientTiming };


export type PerfTarget =
  | {
      kind: "chart";
      id: string;
      label: string;

      request: NativeQueryRequest;
      client?: ClientTiming;
      source: "chart" | "dashboard";

      dashboardId?: string;
    }
  | { kind: "dashboard"; id: string; label: string; tiles: DashboardTile[] };





export function perfTargetFor(ids: {
  chartUuid?: string;
  dashboardUuid?: string;
  dataAppUuid?: string;
}): PerfTarget | undefined {
  if (ids.dataAppUuid) return undefined;
  if (ids.chartUuid) {
    const request = lastChartQuery(ids.chartUuid, ids.dashboardUuid);
    if (!request) return undefined;
    return {
      kind: "chart",
      id: ids.chartUuid,
      label: chartLabelOf(ids.chartUuid, ids.dashboardUuid) ?? "",
      request,
      client: lastQueryTiming(ids.chartUuid, ids.dashboardUuid),
      source: ids.dashboardUuid ? "dashboard" : "chart",
      ...(ids.dashboardUuid ? { dashboardId: ids.dashboardUuid } : {}),
    };
  }
  if (!ids.dashboardUuid) return undefined;
  const tiles = dashboardTimings(ids.dashboardUuid);
  if (!tiles.length) return undefined;
  return {
    kind: "dashboard",
    id: ids.dashboardUuid,
    label: dashboardNameOf(ids.dashboardUuid) ?? "",
    tiles,
  };
}


const hosts: ((target: PerfTarget) => void)[] = [];
const hostListeners = new Set<() => void>();
const emitHosts = () => hostListeners.forEach((l) => l());
const subscribeHosts = (listener: () => void) => {
  hostListeners.add(listener);
  return () => void hostListeners.delete(listener);
};

export function registerPerfHost(handler: (target: PerfTarget) => void): () => void {
  hosts.push(handler);
  emitHosts();
  return () => {
    hosts.splice(hosts.lastIndexOf(handler), 1);
    emitHosts();
  };
}


export const usePerfHost = (): boolean =>
  useSyncExternalStore(
    subscribeHosts,
    () => hosts.length > 0,
    () => false,
  );


export function perfFor(ids: Parameters<typeof perfTargetFor>[0]): void {
  const target = perfTargetFor(ids);
  if (target) hosts.at(-1)?.(target);
}


export function resetPerf(): void {
  recorded.clear();
  explore = undefined;
  draftExplore = undefined;
  hosts.length = 0;
}
