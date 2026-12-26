






import { useSyncExternalStore } from "react";
import { translate } from "@/i18n/runtime";
import type { NativeQueryRequest } from "@/lib/contracts.gen";

export type TileQuery = { chartUuid: string; label: string; query: NativeQueryRequest };

export type AskAi = {
  kind: "chart" | "dashboard" | "dataapp" | "graphic" | "perspective";
  id: string;
  label: string;

  dashboardId?: string;
  query?: NativeQueryRequest;

  queries?: TileQuery[];
};

const MAX_KEYS = 200;
const MAX_TILES = 12;

type Recorded = {
  chartUuid: string;
  dashboardUuid?: string;
  label: string;
  query: NativeQueryRequest;
};

const recorded = new Map<string, Recorded>();
const dashboardKey = (chartUuid: string, dashboardUuid: string) => `${chartUuid}@${dashboardUuid}`;

function put(key: string, value: Recorded) {
  recorded.delete(key);
  recorded.set(key, value);
  while (recorded.size > MAX_KEYS) recorded.delete(recorded.keys().next().value as string);
}


export function recordChartQuery(
  key: { chartUuid: string; dashboardUuid?: string },
  request: NativeQueryRequest,
  label: string,
): void {
  const value = { ...key, label, query: request };
  put(key.chartUuid, { chartUuid: key.chartUuid, label, query: request });
  if (key.dashboardUuid) put(dashboardKey(key.chartUuid, key.dashboardUuid), value);
}


export function lastChartQuery(
  chartUuid: string,
  dashboardUuid?: string,
): NativeQueryRequest | undefined {
  return (
    (dashboardUuid ? recorded.get(dashboardKey(chartUuid, dashboardUuid))?.query : undefined) ??
    recorded.get(chartUuid)?.query
  );
}


export function chartLabelOf(chartUuid: string, dashboardUuid?: string): string | undefined {
  return (
    (dashboardUuid ? recorded.get(dashboardKey(chartUuid, dashboardUuid))?.label : undefined) ??
    recorded.get(chartUuid)?.label
  );
}


const dashboardNames = new Map<string, string>();
export function recordDashboardName(uuid: string, name: string): void {
  dashboardNames.delete(uuid);
  dashboardNames.set(uuid, name);
  while (dashboardNames.size > 50)
    dashboardNames.delete(dashboardNames.keys().next().value as string);
}
export const dashboardNameOf = (uuid: string): string | undefined => dashboardNames.get(uuid);





export function askFor(ids: {
  chartUuid?: string;
  dashboardUuid?: string;
  dataAppUuid?: string;
}): AskAi {
  if (ids.dataAppUuid) return { kind: "dataapp", id: ids.dataAppUuid, label: "" };
  if (ids.chartUuid) {
    const query = lastChartQuery(ids.chartUuid, ids.dashboardUuid);
    return {
      kind: "chart",
      id: ids.chartUuid,
      label: chartLabelOf(ids.chartUuid, ids.dashboardUuid) ?? "",
      ...(ids.dashboardUuid ? { dashboardId: ids.dashboardUuid } : {}),
      ...(query ? { query } : {}),
    };
  }
  const dashboard = ids.dashboardUuid ?? "";
  const queries = dashboardQueries(dashboard);
  return {
    kind: "dashboard",
    id: dashboard,
    label: dashboardNameOf(dashboard) ?? "",
    ...(queries.length ? { queries } : {}),
  };
}


export const askAiLabel = (): string => translate("host:m_2f7d082d5c9e");


export function dashboardQueries(dashboardUuid: string): TileQuery[] {
  return [...recorded.values()]
    .filter((r) => r.dashboardUuid === dashboardUuid)
    .slice(-MAX_TILES)
    .map(({ chartUuid, label, query }) => ({ chartUuid, label, query }));
}


let explore: NativeQueryRequest | undefined;
let draftExplore: NativeQueryRequest | undefined;
const exploreListeners = new Set<() => void>();
const subscribeExplore = (listener: () => void) => {
  exploreListeners.add(listener);
  return () => void exploreListeners.delete(listener);
};

export function recordExploreQuery(request: NativeQueryRequest, draft = false): void {
  const last = draft ? draftExplore : explore;
  if (last && JSON.stringify(last) === JSON.stringify(request)) return;
  if (draft) draftExplore = request;
  else explore = request;
  exploreListeners.forEach((l) => l());
}


export function exploreQueryFor(modelId: string, view: string): NativeQueryRequest | undefined {
  return explore && explore.model_id === modelId && explore.view === view ? explore : undefined;
}

export function useExploreQuery(modelId: string, view: string): NativeQueryRequest | undefined {
  const current = useSyncExternalStore(
    subscribeExplore,
    () => explore,
    () => undefined,
  );
  return current && current.model_id === modelId && current.view === view ? current : undefined;
}


export function useLastExploreQuery(draft = false): NativeQueryRequest | undefined {
  return useSyncExternalStore(
    subscribeExplore,
    () => (draft ? draftExplore : explore),
    () => undefined,
  );
}



const hosts: ((ask: AskAi) => void)[] = [];
const hostListeners = new Set<() => void>();
const emitHosts = () => hostListeners.forEach((l) => l());
const subscribeHosts = (listener: () => void) => {
  hostListeners.add(listener);
  return () => void hostListeners.delete(listener);
};

export function registerAskAiHost(handler: (ask: AskAi) => void): () => void {
  hosts.push(handler);
  emitHosts();
  return () => {
    hosts.splice(hosts.lastIndexOf(handler), 1);
    emitHosts();
  };
}

export const hasAskAiHost = (): boolean => hosts.length > 0;


export const useHasAskAiHost = (): boolean =>
  useSyncExternalStore(subscribeHosts, hasAskAiHost, () => false);


export function askAi(ask: AskAi): void {
  hosts.at(-1)?.(ask);
}


export function resetAskAi(): void {
  recorded.clear();
  dashboardNames.clear();
  explore = undefined;
  draftExplore = undefined;
  hosts.length = 0;
}
