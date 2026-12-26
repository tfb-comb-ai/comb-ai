import { translate } from "@/i18n/runtime";
import type {
  CubeFilter,
  NativeQueryRequest,
  NativeQueryResult,
  QueryResult,
} from "./contracts.gen";

export type QueryFilterOperator =
  | "eq"
  | "equals"
  | "ne"
  | "in"
  | "not_in"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "range"
  | "temporal_range"
  | "like"
  | "is_null"
  | "not_null";
export type QueryFilter = { field: string; op: string; value?: unknown };

const member = (view: string, name: string) => (name.includes(".") ? name : `${view}.${name}`);
const values = (value: unknown) =>
  (Array.isArray(value) ? value : [value]).filter((item) => item != null).map(String);

function filter(view: string, item: QueryFilter): CubeFilter {
  const name = member(view, item.field);
  if (["is_null", "not_null"].includes(item.op))
    return { member: name, operator: item.op === "is_null" ? "notSet" : "set" };
  if (["between", "range"].includes(item.op)) {
    const range = values(item.value);
    if (range.length !== 2) throw new Error(translate("host:m_a143146b50ee", { v0: item.field }));
    return {
      and: [
        { member: name, operator: "gte", values: [range[0]] },
        { member: name, operator: "lte", values: [range[1]] },
      ],
    };
  }
  const operators: Record<string, string> = {
    eq: "equals",
    equals: "equals",
    in: "equals",
    ne: "notEquals",
    not_in: "notEquals",
    like: "contains",
    gt: "gt",
    gte: "gte",
    lt: "lt",
    lte: "lte",
    temporal_range: "inDateRange",
  };
  const operator = operators[item.op];
  if (!operator) throw new Error(translate("host:m_b737fa2dc074", { v0: item.op }));
  return { member: name, operator, values: values(item.value) } as CubeFilter;
}

export function buildNativeQuery(input: {
  modelId: string;
  view: string;
  releaseId?: string;
  snapshotSetId?: string;
  measures?: string[];
  dimensions?: string[];
  segments?: string[];
  filters?: QueryFilter[];
  order?: [string, "asc" | "desc"][];
  limit?: number;
  cursor?: string | null;
}): NativeQueryRequest {
  return {
    model_id: input.modelId,
    view: input.view,
    release_id: input.releaseId,
    snapshot_set_id: input.snapshotSetId,
    cursor: input.cursor,
    query: {
      measures: (input.measures ?? []).map((name) => member(input.view, name)),
      dimensions: (input.dimensions ?? []).map((name) => member(input.view, name)),
      segments: (input.segments ?? []).map((name) => member(input.view, name)),
      filters: (input.filters ?? []).map((item) => filter(input.view, item)),
      order: (input.order ?? []).map(([name, direction]) => [member(input.view, name), direction]),
      limit: input.limit,
    },
  };
}

const metadata = (annotation: NativeQueryResult["annotation"], name: string) => {
  for (const group of ["dimensions", "timeDimensions", "measures"])
    if (annotation[group] && typeof annotation[group] === "object" && name in annotation[group])
      return (annotation[group] as Record<string, Record<string, unknown>>)[name];
  return {};
};


export function toQueryResult(
  response: NativeQueryResult,
  request: NativeQueryRequest,
): QueryResult {
  const names = [
    ...(request.query.dimensions ?? []),
    ...(request.query.timeDimensions ?? []).map((item) => item.dimension),
    ...(request.query.measures ?? []),
  ];
  const columns: QueryResult["columns"] = names.map((name) => {
    const meta = metadata(response.annotation, name);
    const type = String(meta.type ?? "string");
    return {
      name: name.startsWith(`${request.view}.`) ? name.slice(request.view.length + 1) : name,
      label: String(meta.shortTitle ?? meta.title ?? name),
      ...(meta.localizations && typeof meta.localizations === "object"
        ? { localizations: meta.localizations as QueryResult["columns"][number]["localizations"] }
        : {}),
      type: type === "number" ? "decimal" : type === "time" ? "timestamp" : type,
      role: (request.query.measures ?? []).includes(name) ? "metric" : "dimension",
    };
  });
  return {
    columns,
    rows: response.data.map((row) => names.map((name) => row[name] ?? null)),
    next_cursor: response.next_cursor,
    version: response.snapshot_set_id,
    semantic_revision: response.release_id,
    engine_version: "cube-core/1.7.8",
    execution_time_ms: 0,
  };
}

export async function runNativeQuery(
  send: (request: NativeQueryRequest) => Promise<NativeQueryResult>,
  query: NativeQueryRequest,
): Promise<QueryResult> {
  return toQueryResult(await send(query), query);
}
