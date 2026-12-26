"use client";


import dynamic from "next/dynamic";
import { useCallback } from "react";
import { usePageOpening, usePageOpeningNavigation } from "@/components/page-opening-provider";
import { useWhoAmI } from "@/lib/hooks";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { exploreFromHereUrl } from "./explore-handoff";
import type { ChartSpec } from "./inline/spec";
import type { PreviewSource } from "./preview";

export { isLightdashRuntimeSupported } from "./shell/runtime";
export { registerAskAiHost, useExploreQuery, useLastExploreQuery } from "./ask-ai";
export type { AskAi, TileQuery } from "./ask-ai";
export {
  dashboardTimings,
  lastExploreTiming,
  lastQueryTiming,
  perfTargetFor,
  registerPerfHost,
  usePerfHost,
} from "./perf";
export type { ClientTiming, DashboardTile, PerfTarget } from "./perf";
export { previewSource, type PreviewSource } from "./preview";
export { modelsChanged } from "./models-changed";
export { setReportEdit, setReportExport } from "./export-gate";
export type { ReportRename } from "./rename/follow";


export const followReportRenames = (
  ...args: Parameters<typeof import("./rename/follow").followRenames>
) => import("./rename/follow").then((m) => m.followRenames(...args));


export type PreviewOpenWith = { route: string; nonce: number };
let openNonce = 0;

const loading = () => (
  <p className="p-4" role="status">
    正在加载报表层…
  </p>
);

export const LightdashExplorer = dynamic(
  () => import("./shell/pages").then((m) => m.LightdashExplorer),
  { ssr: false, loading },
);


export const LightdashPreviewExplorer = dynamic(
  () => import("./shell/pages").then((m) => m.LightdashPreviewExplorer),
  { ssr: false, loading },
);





export async function previewBringBack(
  source: PreviewSource,
  request: NativeQueryRequest,
  spaceId: string,
): Promise<{ openWith: PreviewOpenWith; dropped: number }> {
  const { previewHandoff } = await import("./preview-handoff");
  const out = previewHandoff(source, request, spaceId);
  return {
    openWith: { route: `${out.path}?${out.search}`, nonce: ++openNonce },
    dropped: out.dropped,
  };
}

export const LightdashSavedChart = dynamic(
  () => import("./shell/pages").then((m) => m.LightdashSavedChart),
  { ssr: false, loading },
);

export const LightdashDashboard = dynamic(
  () => import("./shell/pages").then((m) => m.LightdashDashboard),
  { ssr: false, loading },
);






export const LightdashInlineChart = dynamic(
  () => import("./inline/LightdashInlineChart").then((m) => m.LightdashInlineChart),
  { ssr: false, loading: () => null },
);


export function prefetchInlineChart(): void {
  const load = () => void import("./inline/LightdashInlineChart");
  if (typeof requestIdleCallback === "function") requestIdleCallback(load);
  else setTimeout(load, 200);
}

export type { ChartSpec, CustomChart, StandardChart } from "./inline/spec";
export type {
  InlineChartHandle,
  InlineChartState,
  LightdashInlineChartProps,
} from "./inline/types";





export async function loadChartDocument(
  request: NativeQueryRequest,
  chart: ChartSpec,
  owner: string,
  spaceId: string | undefined,
) {
  const { buildChartDocument } = await import("./inline/chart-document");
  return buildChartDocument(request, chart, owner, spaceId);
}






export function useOpenInExplorer() {
  const { openPage } = usePageOpeningNavigation();
  const { account, mode } = usePageOpening();
  const me = useWhoAmI();
  const owner = me.data?.actor_id ?? "";
  return useCallback(
    async (request: NativeQueryRequest, chart: ChartSpec): Promise<{ dropped: number }> => {
      const { buildExploreHandoff } = await import("./inline/open-in-explorer");
      const handoff = await buildExploreHandoff(request, chart, owner);
      const url = exploreFromHereUrl(handoff.path, handoff.params, undefined, {
        account,
        shared: mode === "browser_tabs",
      });
      if (url) openPage(url);
      return { dropped: handoff.dropped };
    },
    [openPage, account, mode, owner],
  );
}
export { ReportHeaderProvider } from "./report-header";
