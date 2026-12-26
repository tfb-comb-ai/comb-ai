



import {
  BinType,
  CustomDimensionType,
  FilterOperator,
  MetricType,
  TableCalculationTemplateType,
  type AdditionalMetric,
  type CustomDimension,
  type MetricFilterRule,
  type MetricQuery,
  type TableCalculation,
} from "@lightdash/common";
import type {
  OverlayBin,
  OverlayCalculation,
  OverlayFilter,
  OverlayMeasure,
  OverlayRange,
  QueryOverlay,
} from "@/lib/contracts.gen";
import { lightdashError } from "../api/errors";
import { memberRef, type CubeExplore, type MemberRef } from "./explore";

const notSupported = (message: string) => lightdashError("NotSupportedError", 400, message);

const AGGREGATION: Record<string, OverlayMeasure["aggregation"]> = {
  sum: "sum",
  count: "count",
  count_distinct: "count_distinct",
  average: "avg",
  min: "min",
  max: "max",
  median: "median",
  percentile: "percentile",
};
const FILTER: Partial<Record<FilterOperator, OverlayFilter["operator"]>> = {
  [FilterOperator.EQUALS]: "equals",
  [FilterOperator.NOT_EQUALS]: "notEquals",
  [FilterOperator.GREATER_THAN]: "gt",
  [FilterOperator.GREATER_THAN_OR_EQUAL]: "gte",
  [FilterOperator.LESS_THAN]: "lt",
  [FilterOperator.LESS_THAN_OR_EQUAL]: "lte",
  [FilterOperator.NOT_NULL]: "set",
  [FilterOperator.NULL]: "notSet",
  [FilterOperator.INCLUDE]: "contains",
};
const text = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

export const withCustomFields = (
  target: CubeExplore,
  fields: Map<string, MemberRef>,
): CubeExplore => ({ ...target, fields: new Map([...target.fields, ...fields]) });



export function calculationPath(
  c: TableCalculation,
  query: Partial<Pick<MetricQuery, "additionalMetrics" | "tableCalculations">>,
  target: CubeExplore,
): "cube" | "post" {
  if (!("template" in c) || !c.template) return "post";
  const t = c.template;
  const onCalculation = (query.tableCalculations ?? []).some((x) => x.name === t.fieldId);
  if (!t.fieldId || onCalculation) return "post";
  if (t.type === TableCalculationTemplateType.RANK_IN_COLUMN) return "cube";
  if (t.type === TableCalculationTemplateType.PERCENT_OF_COLUMN_TOTAL)
    return additive(query, target, t.fieldId) ? "cube" : "post";
  return "post";
}




export function customFields(
  query: Partial<Pick<MetricQuery, "additionalMetrics" | "customDimensions" | "tableCalculations">>,
  target: CubeExplore,
  withCalculations = true,
): Map<string, MemberRef> {
  const view = target.view;
  const fields = new Map<string, MemberRef>();
  (query.additionalMetrics ?? []).forEach((m, i) =>
    fields.set(`${m.table}_${m.name}`, { member: `${view}.x_m${i}`, kind: "measure" }),
  );
  (query.customDimensions ?? []).forEach((d, i) =>
    fields.set(d.id, {
      member: `${view}.x_b${i}`,
      kind: "dimension",
      order: `${view}.x_b${i}__order`,
    }),
  );
  if (withCalculations)
    (query.tableCalculations ?? []).forEach((c, i) =>
      fields.set(c.name, {
        member: calculationPath(c, query, target) === "cube" ? `${view}.x_c${i}` : `x_c${i}`,
        kind: "measure",
      }),
    );
  return fields;
}

export function toOverlay(
  query: MetricQuery,
  target: CubeExplore,
  fixedRanges: Map<string, OverlayRange[]> = new Map(),
): { overlay: QueryOverlay | null; fields: Map<string, MemberRef> } {
  const short = (member: string) => member.slice(target.view.length + 1);

  const plainDimension = (fieldId: string, what: string) => {
    const ref = memberRef(target, fieldId);
    if (ref.kind !== "dimension" || ref.granularity)
      throw notSupported(`${what}只能基于视图里的普通维度（不含时间粒度）：${fieldId}`);
    return short(ref.member);
  };

  const metricRef = (fieldId: string) => {
    const ref = memberRef(target, fieldId);
    if (ref.kind !== "measure") throw notSupported(`基于指标的自定义指标需要一个指标：${fieldId}`);
    return short(ref.member);
  };
  const measures = (query.additionalMetrics ?? []).map((m, i) =>
    measure(m, i, plainDimension, metricRef),
  );
  const bins = (query.customDimensions ?? []).map((d, i) =>
    bin(d, i, plainDimension, fixedRanges.get(d.id)),
  );

  const base = withCustomFields(target, customFields(query, target, false));
  const calculations = (query.tableCalculations ?? []).flatMap((c, i) =>
    calculationPath(c, query, target) === "cube" ? [calculation(c, i, base, plainDimension)] : [],
  );
  const overlay =
    measures.length || bins.length || calculations.length ? { measures, bins, calculations } : null;
  return { overlay, fields: customFields(query, target) };
}

function measure(
  m: AdditionalMetric,
  i: number,
  plainDimension: (fieldId: string, what: string) => string,
  metricRef: (fieldId: string) => string,
): OverlayMeasure {
  const aggregation = AGGREGATION[m.type];
  if (!aggregation) throw notSupported(`自定义指标类型 ${m.type} 暂不支持`);
  const head = {
    name: `x_m${i}`,
    label: m.label ?? "",
    aggregation,
    ...(aggregation === "percentile" ? { percentile: m.percentile } : {}),
    filters: (m.filters ?? []).map((f) => filter(f, m.table, plainDimension)),
  };


  if (m.baseMetricName) return { ...head, source: metricRef(`${m.table}_${m.baseMetricName}`) };
  if (!m.baseDimensionName) throw notSupported("自定义指标缺少基础维度");
  return { ...head, base: plainDimension(`${m.table}_${m.baseDimensionName}`, "自定义指标") };
}

function filter(
  f: MetricFilterRule,
  table: string,
  plainDimension: (fieldId: string, what: string) => string,
): OverlayFilter {
  const ref = f.target.fieldRef;
  const name = ref.startsWith(`${table}.`) ? ref.slice(table.length + 1) : ref;
  const operator = FILTER[f.operator];
  if (!operator) throw notSupported(`自定义指标的筛选暂不支持：${f.operator}`);
  const member = plainDimension(`${table}_${name}`, "自定义指标的筛选");
  if (operator === "set" || operator === "notSet") return { member, operator };
  return { member, operator, values: (f.values ?? []).map(text) };
}

function bin(
  d: CustomDimension,
  i: number,
  plainDimension: (fieldId: string, what: string) => string,
  fixed: OverlayRange[] | undefined,
): OverlayBin {
  if (d.type !== CustomDimensionType.BIN)
    throw notSupported(
      "SQL 自定义维度不能直接用于查询：请让管理员将它保存为数据集的计算列并发布，再将新列加入语义模型",
    );
  const head = { name: `x_b${i}`, label: d.name, base: plainDimension(d.dimensionId, "分箱") };
  switch (d.binType) {
    case BinType.FIXED_WIDTH:
      return { ...head, kind: "fixed_width", width: String(d.binWidth) };
    case BinType.FIXED_NUMBER:
      if (!fixed) throw new Error(`固定箱数分箱需先查出最小最大值：${d.id}`);
      return { ...head, kind: "custom_range", ranges: fixed };
    case BinType.CUSTOM_RANGE:
      return {
        ...head,
        kind: "custom_range",
        ranges: d.customRange.map((r) => ({
          ...(r.from === undefined ? {} : { lower: String(r.from) }),
          ...(r.to === undefined ? {} : { upper: String(r.to) }),
        })),
      };
    case BinType.CUSTOM_GROUP:
      return {
        ...head,
        kind: "custom_group",
        groups: d.customGroups.map((g) => ({
          label: g.name,
          values: g.values.map((v) => {
            if (v.matchType !== "exact") throw notSupported("分组目前只支持精确匹配");
            return v.value;
          }),
        })),
      };
    default:
      throw notSupported("不支持的分箱方式");
  }
}





function calculation(
  c: TableCalculation,
  i: number,
  target: CubeExplore,
  plainDimension: (fieldId: string, what: string) => string,
): OverlayCalculation {
  const t = (c as { template: { type: string; fieldId: string; partitionBy?: string[] } }).template;
  const ref = memberRef(target, t.fieldId);
  if (ref.kind !== "measure") throw notSupported("表计算只能基于指标");
  const head = {
    name: `x_c${i}`,
    label: c.displayName,
    measure: ref.member.slice(target.view.length + 1),
  };
  if (t.type === TableCalculationTemplateType.RANK_IN_COLUMN)
    return { ...head, kind: "rank", descending: false, partition: [] };
  const partition = (t.partitionBy ?? []).map((id) => plainDimension(id, "表计算的分区"));
  return { ...head, kind: "percent_of_total", partition };
}

const ADDITIVE = new Set<string>([MetricType.SUM, MetricType.COUNT]);


function additive(
  query: Partial<Pick<MetricQuery, "additionalMetrics">>,
  target: CubeExplore,
  fieldId: string,
): boolean {
  const custom = (query.additionalMetrics ?? []).find((m) => `${m.table}_${m.name}` === fieldId);
  const metric = target.explore.tables[target.view].metrics[fieldId.slice(target.view.length + 1)];
  return ADDITIVE.has(custom ? custom.type : (metric?.type ?? ""));
}



export function fixedNumberRanges(min: string, max: string, count: number): OverlayRange[] {
  const scale = Math.max(decimals(min), decimals(max)) + 6;
  const lo = scaled(min, scale);
  const width = (scaled(max, scale) - lo) / BigInt(Math.max(1, Math.floor(count)));
  if (width <= 0n || count < 2) return [{ lower: min }];
  const edges = Array.from({ length: Math.floor(count) - 1 }, (_, k) =>
    unscaled(lo + width * BigInt(k + 1), scale),
  );
  return [
    { upper: edges[0] },
    ...edges.slice(1).map((upper, k) => ({ lower: edges[k], upper })),
    { lower: edges[edges.length - 1] },
  ];
}

const decimals = (v: string) => (v.split(".")[1] ?? "").length;

function scaled(v: string, scale: number): bigint {
  const negative = v.startsWith("-");
  const [int, frac = ""] = v.replace(/^[-+]/, "").split(".");
  const n = BigInt(int + frac.padEnd(scale, "0"));
  return negative ? -n : n;
}

function unscaled(n: bigint, scale: number): string {
  const digits = (n < 0n ? -n : n).toString().padStart(scale + 1, "0");
  const int = digits.slice(0, -scale);
  const frac = digits.slice(-scale).replace(/0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return n < 0n && out !== "0" ? `-${out}` : out;
}
