
import { translate } from "@/i18n/runtime";
import { listChanges } from "@/lib/undo-history";
import { changePhrases, joinPhrases, NOUN } from "@/lib/undo-labels";

type ChartVersion = {
  metricQuery: {
    dimensions: string[];
    metrics: string[];
    filters: unknown;
    sorts: unknown;
    limit: number;
    tableCalculations?: { name: string; displayName?: string }[];
    customDimensions?: unknown;
    additionalMetrics?: unknown;
  };
  chartConfig?: unknown;
  tableConfig?: unknown;
  pivotConfig?: unknown;
};

const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

export function describeChartChange(
  before: ChartVersion,
  after: ChartVersion,
  labelOf: (fieldId: string) => string,
): string {
  const [was, now] = [before.metricQuery, after.metricQuery];
  const fields = listChanges(
    [...was.dimensions, ...was.metrics],
    [...now.dimensions, ...now.metrics],
    (id) => id,
  );
  const calcs = listChanges(
    was.tableCalculations ?? [],
    now.tableCalculations ?? [],
    (c) => c.name,
  );
  const calcLabel = new Map(
    [...(was.tableCalculations ?? []), ...(now.tableCalculations ?? [])].map((c) => [
      c.name,
      c.displayName || c.name,
    ]),
  );
  const phrases = [
    ...changePhrases(NOUN.field(), {
      added: fields.added.map(labelOf),
      removed: fields.removed.map(labelOf),
      changed: [],
    }),
    ...changePhrases(NOUN.calculation(), {
      added: calcs.added.map((n) => calcLabel.get(n) ?? n),
      removed: calcs.removed.map((n) => calcLabel.get(n) ?? n),
      changed: calcs.changed.map((n) => calcLabel.get(n) ?? n),
    }),
    differs(was.filters, now.filters) ? translate("host:m_64a9721fec33") : "",
    differs(was.sorts, now.sorts) ? translate("host:m_939d0955a04c") : "",
    was.limit !== now.limit ? translate("host:m_9228f9a535f9") : "",
    differs(before.chartConfig, after.chartConfig) ? translate("host:m_53acca9a0850") : "",
    differs(before.tableConfig, after.tableConfig) || differs(before.pivotConfig, after.pivotConfig)
      ? translate("host:m_8e966750c75d")
      : "",
  ].filter(Boolean);
  return joinPhrases(phrases, translate("host:m_f797b44cfd54"));
}

type Tile = { uuid?: string; type?: string; properties?: Record<string, unknown> } & Record<
  string,
  unknown
>;
type DashboardState = {
  tiles: Tile[] | undefined;
  filters: unknown;
  tabs: { uuid: string; name: string }[];
};

const tileTitle = (tile: Tile) =>
  String(tile.properties?.title || tile.properties?.chartName || tile.type || tile.uuid);

export function describeDashboardChange(before: DashboardState, after: DashboardState): string {
  const titles = new Map(
    [...(before.tiles ?? []), ...(after.tiles ?? [])].map((t) => [String(t.uuid), tileTitle(t)]),
  );

  const settled = ({ x, y, w, h, ...rest }: Tile) => rest;
  const tiles = listChanges(
    (before.tiles ?? []).map(settled),
    (after.tiles ?? []).map(settled),
    (t) => String(t.uuid),
  );
  const named = (ids: string[]) => ids.map((id) => titles.get(id) ?? id);
  const tabs = listChanges(before.tabs ?? [], after.tabs ?? [], (t) => t.uuid);
  const tabName = new Map(
    [...(before.tabs ?? []), ...(after.tabs ?? [])].map((t) => [t.uuid, t.name]),
  );
  const phrases = [
    ...changePhrases(NOUN.tile(), {
      added: named(tiles.added),
      removed: named(tiles.removed),
      changed: named(tiles.changed),
    }),
    ...changePhrases(NOUN.tab(), {
      added: tabs.added.map((id) => tabName.get(id) ?? id),
      removed: tabs.removed.map((id) => tabName.get(id) ?? id),
      changed: tabs.changed.map((id) => tabName.get(id) ?? id),
    }),
    differs(before.filters, after.filters) ? translate("host:m_64a9721fec33") : "",
  ].filter(Boolean);
  return joinPhrases(phrases, translate("host:m_7a3159ee2601"));
}
