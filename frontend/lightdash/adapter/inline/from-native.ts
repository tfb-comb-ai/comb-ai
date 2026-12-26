




import {
  CustomFormatType,
  DimensionType,
  FieldType,
  type CompiledDimension,
  MetricType,
  type CompiledMetric,
  type MetricQuery,
} from "@lightdash/common";
import { comparePercentColumns } from "@/lib/assistant/native-table";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import type { CubeExplore } from "../cube/explore";

type NativeQuery = {
  dimensions?: string[];
  timeDimensions?: { dimension: string; granularity?: string }[];
  measures?: string[];
  order?: [string, "asc" | "desc"][];
  limit?: number;
};

export type FromNative = {


  target: CubeExplore;
  metricQuery: MetricQuery;

  fieldIds: string[];

  memberToField: Map<string, string>;
};

const key = (member: string, granularity?: string) => `${member}|${granularity ?? ""}`;

type Computed = { name: string; label?: string; kind?: string };


const PERCENT_CALCULATIONS = new Set([
  "percent_of_total",
  "percent_of_previous",
  "percent_change_from_previous",
]);








export function withComputedMembers(request: NativeQueryRequest, target: CubeExplore): CubeExplore {
  const overlay = [
    ...(request.overlay?.measures ?? []),
    ...(request.overlay?.calculations ?? []),
  ] as Computed[];
  const bins = (request.overlay?.bins ?? []) as Computed[];
  const post = (request.post?.calculations ?? []) as Computed[];
  if (!overlay.length && !bins.length && !post.length) return target;
  const percent = comparePercentColumns(request);
  const view = target.view;
  const table = target.explore.tables[view]!;
  const metrics = { ...table.metrics };
  const dimensions = { ...table.dimensions };
  const fields = new Map(target.fields);
  const add = (item: Computed, member: string) => {
    metrics[item.name] = {
      name: item.name,
      label: item.label || item.name,
      table: view,
      tableLabel: table.label,
      description: "",
      sql: "",
      compiledSql: "",
      tablesReferences: [view],
      hidden: false,
      index: Object.keys(metrics).length,
      fieldType: FieldType.METRIC,
      type: MetricType.NUMBER,
      ...(percent.has(item.name) || PERCENT_CALCULATIONS.has(item.kind ?? "")
        ? { formatOptions: { type: CustomFormatType.PERCENT } }
        : {}),
    } as CompiledMetric;
    fields.set(`${view}_${item.name}`, { member, kind: "measure" });
  };
  overlay.forEach((m) => add(m, `${view}.${m.name}`));
  post.forEach((c) => add(c, c.name));
  bins.forEach((b) => {
    dimensions[b.name] = {
      name: b.name,
      label: b.label || b.name,
      table: view,
      tableLabel: table.label,
      description: "",
      sql: "",
      compiledSql: "",
      tablesReferences: [view],
      hidden: false,
      index: Object.keys(dimensions).length,
      fieldType: FieldType.DIMENSION,
      type: DimensionType.STRING,
    } as CompiledDimension;
    fields.set(`${view}_${b.name}`, { member: `${view}.${b.name}`, kind: "dimension" });
  });
  return {
    ...target,
    fields,
    explore: {
      ...target.explore,
      tables: { ...target.explore.tables, [view]: { ...table, metrics, dimensions } },
    },
  };
}

export function fromNative(request: NativeQueryRequest, base: CubeExplore): FromNative {
  const target = withComputedMembers(request, base);
  const query = request.query as NativeQuery;

  const byMember = new Map<string, string>();
  for (const [fieldId, ref] of target.fields)
    if (!byMember.has(key(ref.member, ref.granularity)))
      byMember.set(key(ref.member, ref.granularity), fieldId);
  const idOf = (member: string, granularity?: string): string => {
    const id = byMember.get(key(member, granularity));
    if (!id)
      throw new Error(
        `查询里的成员不在模型里：${member}${granularity ? `（${granularity}）` : ""}`,
      );
    return id;
  };

  const memberToField = new Map<string, string>();
  const dimensions = (query.dimensions ?? []).map((member) => {
    const id = idOf(member);
    memberToField.set(member, id);
    return id;
  });

  const times = (query.timeDimensions ?? [])
    .filter(({ granularity }) => granularity)
    .map(({ dimension, granularity }) => {
      const id = idOf(dimension, granularity);
      memberToField.set(dimension, id);
      return id;
    });
  const metrics = (query.measures ?? []).map((member) => {
    const id = idOf(member);
    memberToField.set(member, id);
    return id;
  });

  const calculations = ((request.post?.calculations ?? []) as Computed[]).map(({ name }) => {
    const id = idOf(name);
    memberToField.set(name, id);
    return id;
  });
  const sorts = (query.order ?? []).flatMap(([member, direction]) => {
    const fieldId = memberToField.get(member);
    return fieldId ? [{ fieldId, descending: direction === "desc" }] : [];
  });

  const metricQuery = {
    exploreName: target.explore.name,
    dimensions: [...dimensions, ...times],
    metrics: [...metrics, ...calculations],
    filters: {},
    sorts,
    limit: query.limit ?? 500,
    tableCalculations: [],
  } as unknown as MetricQuery;
  return {
    target,
    metricQuery,
    fieldIds: [...dimensions, ...times, ...metrics, ...calculations],
    memberToField,
  };
}
