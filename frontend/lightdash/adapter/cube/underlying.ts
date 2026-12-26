


import {
  getDimensions,
  isField,
  isMetric,
  type Explore,
  type Filters,
  type MetricQuery,
  type SortField,
} from "@lightdash/common";


export const UNDERLYING_MAX_ROWS = 5_000;

const DEFAULT_ROWS = 500;

export type UnderlyingRequest = {
  underlyingDataItemId?: string;
  filters?: Filters;
  sorts?: SortField[];
  limit?: number | null;
};



export function underlyingDimensions(explore: Explore, itemId?: string): string[] {
  const table = explore.tables[explore.baseTable];
  const item = itemId
    ? Object.values(table?.metrics ?? {}).find((m) => `${m.table}_${m.name}` === itemId)
    : undefined;
  const wanted =
    item && isField(item) && isMetric(item)
      ? (item.showUnderlyingValues ?? table?.defaultShowUnderlyingValues)
      : table?.defaultShowUnderlyingValues;
  const raw = getDimensions(explore).filter((d) => !d.hidden && !d.timeInterval);
  const id = (d: (typeof raw)[number]) => `${d.table}_${d.name}`;
  if (!wanted?.length) return raw.map(id);
  const byName = new Map(raw.map((d) => [d.name, d]));
  const picked = wanted
    .map((name) => byName.get(name) ?? byName.get(name.split(".").pop() ?? ""))
    .filter((d): d is (typeof raw)[number] => !!d);

  return (picked.length ? picked : raw).map(id);
}

export function underlyingQuery(
  source: MetricQuery,
  explore: Explore,
  request: UnderlyingRequest,
): MetricQuery {
  const limit =
    request.limit === null
      ? UNDERLYING_MAX_ROWS
      : Math.min(request.limit ?? DEFAULT_ROWS, UNDERLYING_MAX_ROWS);
  return {
    exploreName: source.exploreName,
    dimensions: underlyingDimensions(explore, request.underlyingDataItemId),
    metrics: [],

    filters: request.filters?.dimensions ? { dimensions: request.filters.dimensions } : {},
    sorts: request.sorts ?? [],
    limit,
    tableCalculations: [],
    additionalMetrics: [],
    customDimensions: source.customDimensions,
  };
}
