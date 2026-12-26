import type {
  NativeQueryRequest,
  NativeQueryResult,
  PublishedSemanticModel,
} from "@/lib/contracts.gen";








export type QueryEvent = {

  card?: string;
  request: NativeQueryRequest;
  result?: NativeQueryResult;
  error?: string;

  gone?: boolean;
};

export type CardQueryEntry = {

  key: string;
  request: NativeQueryRequest;

  result?: NativeQueryResult;

  error?: string;

  gone?: boolean;
};


export type CardQueries = Record<string, CardQueryEntry[]>;


export const MAX_PER_CARD = 6;

export const MAX_SNAPSHOT = 200;

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sorted((value as never)[key]);
    return out;
  }
  return value;
};


export const goneRequests = (state: CardQueries): NativeQueryRequest[] =>
  Object.values(state)
    .flat()
    .filter((entry) => entry.gone)
    .map((entry) => entry.request);


export const stableKey = (value: unknown): string => JSON.stringify(sorted(value));





export function recordQuery(state: CardQueries, event: QueryEvent): CardQueries {
  const card = event.card ?? "";
  const key = stableKey(event.request);
  const entry: CardQueryEntry = {
    key,
    request: event.request,
    ...(event.result ? { result: event.result } : {}),
    ...(event.error !== undefined && !event.result ? { error: event.error } : {}),
    ...(event.gone ? { gone: true } : {}),
  };
  const kept = (state[card] ?? []).filter((item) => item.key !== key);
  return { ...state, [card]: [...kept, entry].slice(-MAX_PER_CARD) };
}

export const entriesOf = (state: CardQueries, card: string): CardQueryEntry[] => state[card] ?? [];
export const requestsOf = (state: CardQueries, card: string): NativeQueryRequest[] =>
  entriesOf(state, card).map((entry) => entry.request);


export type SnapshotStore = Record<
  string,
  { request: NativeQueryRequest; result: NativeQueryResult }
>;





export function recordSnapshot(store: SnapshotStore, event: QueryEvent): SnapshotStore {
  if (!event.result) return store;
  const key = stableKey(event.request);
  const { [key]: _old, ...rest } = store;
  const next = { ...rest, [key]: { request: event.request, result: event.result } };
  const keys = Object.keys(next);
  if (keys.length <= MAX_SNAPSHOT) return next;
  return Object.fromEntries(keys.slice(-MAX_SNAPSHOT).map((k) => [k, next[k]!]));
}

export const snapshotOf = (
  store: SnapshotStore,
): { request: NativeQueryRequest; result: NativeQueryResult }[] => Object.values(store);

export type Field = { name: string; label: string };
export type RequestDescription = {
  model: string;
  view: string;
  measures: Field[];
  dimensions: Field[];
  time: { field: Field; granularity?: string; range?: string | string[] }[];
  filters: { field: Field; operator: string; values: string[]; group?: "or" }[];
  order: { field: Field; direction: string }[];
  limit?: number;
};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);





export function describeRequest(
  request: NativeQueryRequest,
  model?: PublishedSemanticModel,
): RequestDescription {
  const view = model?.members.find((item) => item.name === request.view);
  const members = [...(view?.dimensions ?? []), ...(view?.measures ?? [])];
  const field = (name: string): Field => {
    const bare = name.startsWith(`${request.view}.`) ? name.slice(request.view.length + 1) : name;
    const found = members.find((item) => item.name === bare || item.name === name);
    return { name, label: found?.label || name };
  };
  const query = (isRecord(request.query) ? request.query : {}) as Record<string, unknown>;

  const leaves = (filters: unknown, group?: "or"): RequestDescription["filters"] => {
    if (!Array.isArray(filters)) return [];
    return filters.flatMap((item): RequestDescription["filters"] => {
      if (!isRecord(item)) return [];
      if (Array.isArray(item.and)) return leaves(item.and, group);
      if (Array.isArray(item.or)) return leaves(item.or, "or");
      if (typeof item.member !== "string" || typeof item.operator !== "string") return [];
      return [
        {
          field: field(item.member),
          operator: item.operator,
          values: strings(item.values),
          ...(group ? { group } : {}),
        },
      ];
    });
  };

  const order: RequestDescription["order"] = [];
  if (Array.isArray(query.order)) {
    for (const pair of query.order)
      if (Array.isArray(pair) && typeof pair[0] === "string")
        order.push({ field: field(pair[0]), direction: String(pair[1] ?? "asc") });
  } else if (isRecord(query.order)) {
    for (const [name, direction] of Object.entries(query.order))
      order.push({ field: field(name), direction: String(direction) });
  }

  const time = Array.isArray(query.timeDimensions)
    ? query.timeDimensions.flatMap((item): RequestDescription["time"] => {
        if (!isRecord(item) || typeof item.dimension !== "string") return [];
        const range = item.dateRange;
        return [
          {
            field: field(item.dimension),
            ...(typeof item.granularity === "string" ? { granularity: item.granularity } : {}),
            ...(typeof range === "string" ||
            (Array.isArray(range) && range.every((r) => typeof r === "string"))
              ? { range: range as string | string[] }
              : {}),
          },
        ];
      })
    : [];

  return {
    model: model?.name || request.model_id,
    view: view?.title || request.view,
    measures: strings(query.measures).map(field),
    dimensions: strings(query.dimensions).map(field),
    time,
    filters: leaves(query.filters),
    order,
    ...(typeof query.limit === "number" ? { limit: query.limit } : {}),
  };
}
