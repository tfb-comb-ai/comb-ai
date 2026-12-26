











import { reportId, uuid5 } from "../code-change";

const COLUMNS = 36;
const WIDTH = 18;
const HEIGHT = 6;
const BIG_NUMBER_HEIGHT = 2;

export type Tile = {
  uuid: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tabUuid: string | null;
  properties: { title: string; hideTitle: boolean; savedChartUuid: string };
};

export type DashboardConfig = {
  tiles?: Partial<Tile>[];
  tabs?: { uuid: string }[];
  filters?: unknown;
  description?: string;
  [key: string]: unknown;
};




export async function newTiles(args: {
  spaceId: string;
  dashboardCode: string;
  config: DashboardConfig;
  charts: { code: string; big?: boolean }[];
}): Promise<Tile[]> {
  const { spaceId, dashboardCode, config, charts } = args;
  const existing = config.tiles ?? [];
  const tab = config.tabs?.[0]?.uuid ?? null;
  const used = new Set(
    existing.map((t) => (t.properties as { savedChartUuid?: string } | undefined)?.savedChartUuid),
  );
  let bottom = 0;
  for (const t of existing) {
    if ((t.tabUuid ?? null) === tab) bottom = Math.max(bottom, (t.y ?? 0) + (t.h ?? 0));
  }
  const out: Tile[] = [];
  let x = 0;
  let y = bottom;
  let rowHeight = 0;
  for (const chart of charts) {
    const chartId = await reportId(spaceId, "chart", chart.code);
    if (used.has(chartId)) continue;
    used.add(chartId);
    const h = chart.big ? BIG_NUMBER_HEIGHT : HEIGHT;
    if (x + WIDTH > COLUMNS) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    out.push({
      uuid: await uuid5(chartId, `tile:${dashboardCode}`),
      type: "saved_chart",
      x,
      y,
      w: WIDTH,
      h,
      tabUuid: tab,
      properties: { title: "", hideTitle: false, savedChartUuid: chartId },
    });
    x += WIDTH;
    rowHeight = Math.max(rowHeight, h);
  }
  return out;
}





export function newDashboard(
  tiles: Tile[],
  description?: string,
): { kind: "dashboard"; binding: null; config: DashboardConfig & { tiles: Tile[] } } {
  return {
    kind: "dashboard",
    binding: null,
    config: {
      tiles,
      filters: { dimensions: [], metrics: [], tableCalculations: [] },
      tabs: [],
      ...(description ? { description } : {}),
    },
  };
}
