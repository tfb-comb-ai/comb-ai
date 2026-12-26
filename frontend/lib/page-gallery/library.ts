




export type Source = "official" | "mine" | "team";
export type LibraryKind = "analysis" | "style" | "component";

export type LibraryItem = {
  kind: LibraryKind;
  id: string;
  name: string;
  description: string;
  source: Source;

  tags: string[];

  dark?: boolean;
};


export const STYLE_TAGS = ["商务", "极简", "科技", "创意", "复古", "编辑"] as const;

export type Filter = {
  source: "all" | Source;
  tag: string | null;
  tone: "all" | "light" | "dark";
  query: string;
};

export const NO_FILTER: Filter = { source: "all", tag: null, tone: "all", query: "" };

export function filterItems(items: readonly LibraryItem[], filter: Filter): LibraryItem[] {
  const q = filter.query.trim().toLocaleLowerCase();
  return items.filter(
    (item) =>
      (filter.source === "all" || item.source === filter.source) &&
      (!filter.tag || item.tags.includes(filter.tag)) &&
      (filter.tone === "all" || (filter.tone === "dark") === !!item.dark) &&
      (!q ||
        `${item.name} ${item.description} ${item.id} ${item.tags.join(" ")}`
          .toLocaleLowerCase()
          .includes(q)),
  );
}


export type Prefs = { favorites: string[]; pinned: string[] };
export const NO_PREFS: Prefs = { favorites: [], pinned: [] };

const toggle = (list: string[], id: string, front = false): string[] =>
  list.includes(id) ? list.filter((x) => x !== id) : front ? [id, ...list] : [...list, id];

export const toggleFavorite = (prefs: Prefs, id: string): Prefs => ({
  ...prefs,
  favorites: toggle(prefs.favorites, id),
});

export const togglePin = (prefs: Prefs, id: string): Prefs => ({
  ...prefs,
  pinned: toggle(prefs.pinned, id, true),
});





export function rank<T extends { id: string }>(items: readonly T[], prefs: Prefs): T[] {
  const pinned = prefs.pinned
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is T => !!item);
  const fav = new Set(prefs.favorites);
  const taken = new Set(pinned.map((item) => item.id));
  return [
    ...pinned,
    ...items.filter((item) => !taken.has(item.id) && fav.has(item.id)),
    ...items.filter((item) => !taken.has(item.id) && !fav.has(item.id)),
  ];
}


export function parsePrefs(raw: string | null): Prefs {
  try {
    const value = JSON.parse(raw ?? "") as Partial<Prefs>;
    const ids = (list: unknown) =>
      Array.isArray(list)
        ? [
            ...new Set(
              list.filter((x): x is string => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x)),
            ),
          ].slice(0, 100)
        : [];
    return { favorites: ids(value.favorites), pinned: ids(value.pinned) };
  } catch {
    return NO_PREFS;
  }
}


export const step = (index: number, delta: number, total: number): number =>
  total <= 0 ? 0 : (((index + delta) % total) + total) % total;


const CATEGORY: [string, string[]][] = [
  ["指标", ["kpi", "kpi-group", "kpi-trend", "gauge", "progress", "bullet", "findings"]],
  [
    "趋势与对比",
    ["trend", "bar", "combo", "stack100", "dumbbell", "small-multiples", "waterfall", "pareto"],
  ],
  ["构成与层级", ["donut", "breakdown", "treemap", "sunburst", "funnel", "funnel-compare"]],
  [
    "分布与关系",
    ["scatter", "heatmap", "radar", "histogram", "boxplot", "calendar", "quadrant", "frontier"],
  ],
  [
    "流向与时序",
    ["sankey", "stage-flow", "timeline", "activity", "event-axis", "cohort", "tile-map"],
  ],
  ["表格", ["table", "pivot", "score-matrix"]],
  ["筛选", ["filter", "date-range", "number-range", "toggle"]],
  ["布局与说明", ["panel", "note", "tabs", "collapse"]],
];
export const COMPONENT_CATEGORIES = CATEGORY.map(([name]) => name);
export const categoryOf = (id: string): string =>
  CATEGORY.find(([, ids]) => ids.includes(id))?.[0] ?? "其他";
