
import {
  DateGranularity,
  DimensionType,
  FilterOperator,
  addDashboardFiltersToMetricQuery,
  dateGranularityToTimeFrameMap,
  getAvailableFilterFieldIds,
  getDashboardFiltersForTile,
  getItemId,
  type DashboardFilterRule,
  type DashboardFilters,
  type Explore,
  type FilterGroupItem,
  type FilterRule,
  type MetricQuery,
  type SortField,
} from "@lightdash/common";
import type { CubeFilter, NativeQueryRequest, OverlayRange } from "@/lib/contracts.gen";
import { lightdashError } from "../api/errors";
import { memberRef, type CubeExplore } from "./explore";
import { calculationPath, toOverlay, withCustomFields } from "./overlay";
import { toPost } from "./postprocess";

const notSupported = (message: string) => lightdashError("NotSupportedError", 400, message);

const OPERATOR: Partial<Record<FilterOperator, string>> = {
  [FilterOperator.EQUALS]: "equals",
  [FilterOperator.NOT_EQUALS]: "notEquals",
  [FilterOperator.INCLUDE]: "contains",
  [FilterOperator.NOT_INCLUDE]: "notContains",
  [FilterOperator.STARTS_WITH]: "startsWith",
  [FilterOperator.ENDS_WITH]: "endsWith",
  [FilterOperator.LESS_THAN]: "lt",
  [FilterOperator.LESS_THAN_OR_EQUAL]: "lte",
  [FilterOperator.GREATER_THAN]: "gt",
  [FilterOperator.GREATER_THAN_OR_EQUAL]: "gte",
};

function isTime(target: CubeExplore, fieldId: string): boolean {
  const name = fieldId.slice(target.view.length + 1);
  const type = target.explore.tables[target.view].dimensions[name]?.type;
  return type === DimensionType.DATE || type === DimensionType.TIMESTAMP;
}

const text = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));




function wallClock(v: string): string {
  if (v.includes("T") && /(Z|[+-]\d{2}:?\d{2})$/i.test(v)) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 23);
  }
  return v;
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const DAY = 86_400_000;





function grainRange(value: string, grain: string | undefined): [string, string] {
  const w = wallClock(value);
  if (!grain) return [w, w];
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(w);
  if (!m) throw notSupported(`无法识别的日期：${value}`);
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) - 1 : 0;
  const day = new Date(Date.UTC(y, mo, m[3] ? Number(m[3]) : 1));
  switch (grain) {
    case "day":
      return [ymd(day), ymd(day)];
    case "week": {
      const start = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
      return [ymd(start), ymd(new Date(start.getTime() + 6 * DAY))];
    }
    case "month":
      return [ymd(new Date(Date.UTC(y, mo, 1))), ymd(new Date(Date.UTC(y, mo + 1, 0)))];
    case "quarter": {
      const q = Math.floor(mo / 3) * 3;
      return [ymd(new Date(Date.UTC(y, q, 1))), ymd(new Date(Date.UTC(y, q + 3, 0)))];
    }
    case "year":
      return [`${y}-01-01`, `${y}-12-31`];
    default:
      throw notSupported(`不支持的时间粒度：${grain}`);
  }
}


const endOfDay = (d: string) => (d.includes("T") ? d : `${d}T23:59:59.999`);


function nowIn(timezone: string): Date {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  );
  return new Date(
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      now.getUTCMilliseconds(),
    ),
  );
}

const MS: Record<string, number> = {
  seconds: 1e3,
  minutes: 6e4,
  hours: 36e5,
  days: 864e5,
  weeks: 6048e5,
};
const MONTHS: Record<string, number> = { months: 1, quarters: 3, years: 12 };


function add(d: Date, n: number, unit: string): Date {
  if (unit in MS) return new Date(d.getTime() + n * MS[unit]);
  const out = new Date(d);
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + n * MONTHS[unit]);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(d.getUTCDate(), last));
  return out;
}


function startOf(d: Date, unit: string): Date {
  const out = new Date(d);
  out.setUTCMilliseconds(0);
  if (unit === "seconds") return out;
  out.setUTCSeconds(0);
  if (unit === "minutes") return out;
  out.setUTCMinutes(0);
  if (unit === "hours") return out;
  out.setUTCHours(0);
  if (unit === "days") return out;
  if (unit === "weeks") return new Date(out.getTime() - ((out.getUTCDay() + 6) % 7) * DAY);
  out.setUTCDate(1);
  if (unit === "months") return out;
  if (unit === "quarters") out.setUTCMonth(Math.floor(out.getUTCMonth() / 3) * 3);
  else out.setUTCMonth(0);
  return out;
}

const wall = (d: Date) => d.toISOString().slice(0, 23);
const before = (d: Date) => new Date(d.getTime() - 1);



function relative(
  member: string,
  rule: FilterRule,
  timezone: string,
  granularity: string | undefined,
): CubeFilter | null {
  const settings = (rule as { settings?: { unitOfTime?: string; completed?: boolean } }).settings;
  const unit = settings?.unitOfTime ?? "days";
  if (rule.operator === FilterOperator.IN_PERIOD_TO_DATE)
    throw notSupported("“本期至今”暂不支持：请改为指定明确的日期范围");
  if (!(unit in MS) && !(unit in MONTHS)) throw notSupported(`相对日期暂不支持该单位：${unit}`);
  const now = nowIn(timezone);
  const current =
    rule.operator === FilterOperator.IN_THE_CURRENT ||
    rule.operator === FilterOperator.NOT_IN_THE_CURRENT;
  const n = Number(rule.values?.[0]);
  if (!current && !Number.isFinite(n)) return null;
  let from: Date;
  let to: Date;
  if (current) {
    from = startOf(now, unit);
    to = before(add(from, 1, unit));
  } else if (rule.operator === FilterOperator.IN_THE_NEXT) {
    from = settings?.completed ? startOf(add(now, 1, unit), unit) : now;
    to = settings?.completed ? before(add(from, n, unit)) : add(now, n, unit);
  } else {
    to = settings?.completed ? before(startOf(now, unit)) : now;
    from = add(settings?.completed ? startOf(now, unit) : now, -n, unit);
  }
  const negated =
    rule.operator === FilterOperator.NOT_IN_THE_PAST ||
    rule.operator === FilterOperator.NOT_IN_THE_CURRENT;



  if (granularity) {
    const unit = `${granularity}s`;
    const start = startOf(from, unit);
    from = start.getTime() === from.getTime() ? from : add(start, 1, unit);
    to = before(add(startOf(to, unit), 1, unit));
    if (from > to)

      return negated
        ? { member, operator: "set" }
        : {
            and: [
              { member, operator: "set" },
              { member, operator: "notSet" },
            ],
          };
  }
  return {
    member,
    operator: negated ? "notInDateRange" : "inDateRange",
    values: [wall(from), wall(to)],
  } as CubeFilter;
}

const RELATIVE = new Set<string>([
  FilterOperator.IN_THE_PAST,
  FilterOperator.NOT_IN_THE_PAST,
  FilterOperator.IN_THE_NEXT,
  FilterOperator.IN_THE_CURRENT,
  FilterOperator.NOT_IN_THE_CURRENT,
  FilterOperator.IN_PERIOD_TO_DATE,
]);

function leaf(target: CubeExplore, rule: FilterRule): CubeFilter | null {
  if (rule.disabled) return null;
  const { member, granularity } = memberRef(target, rule.target.fieldId);
  if (rule.operator === FilterOperator.NULL) return { member, operator: "notSet" };
  if (rule.operator === FilterOperator.NOT_NULL) return { member, operator: "set" };
  if (RELATIVE.has(rule.operator)) {
    if (!isTime(target, rule.target.fieldId)) throw notSupported("相对日期只能用于日期字段");
    return relative(member, rule, target.timezone, granularity);
  }
  const values = (rule.values ?? [])
    .filter((v: unknown) => v !== null && v !== undefined && v !== "")
    .map(text);
  if (values.length === 0) return null;
  const time = isTime(target, rule.target.fieldId);
  const range = (v: string) => grainRange(v, granularity);
  if (rule.operator === FilterOperator.IN_BETWEEN) {
    if (values.length !== 2) throw notSupported("“介于”需要起止两个值");
    return time
      ? { member, operator: "inDateRange", values: [range(values[0])[0], range(values[1])[1]] }
      : {
          and: [
            { member, operator: "gte", values: [values[0]] },
            { member, operator: "lte", values: [values[1]] },
          ],
        };
  }
  if (rule.operator === FilterOperator.NOT_IN_BETWEEN) {
    if (values.length !== 2) throw notSupported("“不在区间”需要起止两个值");
    return time
      ? { member, operator: "notInDateRange", values: [range(values[0])[0], range(values[1])[1]] }
      : {
          or: [
            { member, operator: "lt", values: [values[0]] },
            { member, operator: "gt", values: [values[1]] },
          ],
        };
  }
  if (time) {
    if (rule.operator === FilterOperator.EQUALS) {
      const each = values.map(
        (v) => ({ member, operator: "inDateRange", values: range(v) }) as CubeFilter,
      );
      return each.length === 1 ? each[0] : { or: each };
    }
    if (rule.operator === FilterOperator.LESS_THAN)
      return { member, operator: "beforeDate", values: [range(values[0])[0]] };
    if (rule.operator === FilterOperator.GREATER_THAN)
      return { member, operator: "afterDate", values: [endOfDay(range(values[0])[1])] };
    if (rule.operator === FilterOperator.LESS_THAN_OR_EQUAL)
      return { member, operator: "beforeOrOnDate", values: [endOfDay(range(values[0])[1])] };
    if (rule.operator === FilterOperator.GREATER_THAN_OR_EQUAL)
      return { member, operator: "afterOrOnDate", values: [range(values[0])[0]] };
    if (rule.operator === FilterOperator.NOT_EQUALS) {

      const each = values.map(
        (v) => ({ member, operator: "notInDateRange", values: range(v) }) as CubeFilter,
      );
      return { or: [each.length === 1 ? each[0] : { and: each }, { member, operator: "notSet" }] };
    }
    throw notSupported(`日期字段暂不支持该筛选方式：${rule.operator}`);
  }
  const op = OPERATOR[rule.operator];
  if (!op) throw notSupported(`暂不支持该筛选方式：${rule.operator}`);
  return { member, operator: op, values } as CubeFilter;
}

function group(target: CubeExplore, node: FilterGroupItem | undefined): CubeFilter | null {
  if (!node) return null;
  if ("target" in node) return leaf(target, node as FilterRule);
  const key = "and" in node ? "and" : "or";
  const children = (node as unknown as Record<string, FilterGroupItem[]>)[key] ?? [];
  const items = children
    .map((child) => group(target, child))
    .filter((x): x is CubeFilter => x !== null);
  return items.length ? ({ [key]: items } as CubeFilter) : null;
}

export function toNativeQuery(
  query: MetricQuery,
  base: CubeExplore,
  fixedRanges?: Map<string, OverlayRange[]>,
): NativeQueryRequest {
  const { overlay, fields } = toOverlay(query, base, fixedRanges);
  const post = toPost(query, base);
  const target = withCustomFields(base, fields);
  const dimensions: string[] = [];
  const timeDimensions: { dimension: string; granularity: string }[] = [];
  for (const id of query.dimensions) {
    const r = memberRef(target, id);
    if (r.granularity) timeDimensions.push({ dimension: r.member, granularity: r.granularity });
    else if (!dimensions.includes(r.member)) dimensions.push(r.member);
  }

  const cubeCalcs = (query.tableCalculations ?? []).filter(
    (c) => calculationPath(c, query, base) === "cube",
  );
  const postCalcs = new Set(
    (query.tableCalculations ?? []).filter((c) => !cubeCalcs.includes(c)).map((c) => c.name),
  );
  const measures = [...query.metrics, ...cubeCalcs.map((c) => c.name)].map(
    (id) => memberRef(target, id).member,
  );
  const order: [string, "asc" | "desc"][] = [];
  for (const s of query.sorts) {

    if (postCalcs.has(s.fieldId)) continue;
    const r = memberRef(target, s.fieldId);

    const member = r.order ?? r.member;
    if (r.order && !dimensions.includes(r.order)) dimensions.push(r.order);

    if (!order.some(([m]) => m === member)) order.push([member, s.descending ? "desc" : "asc"]);
  }


  for (const r of fields.values())
    if (
      r.order &&
      !dimensions.includes(r.order) &&
      post?.calculations?.some((c) => c.sql.includes(`"${r.order}"`))
    )
      dimensions.push(r.order);
  const filters = [
    group(target, query.filters.dimensions),
    group(target, query.filters.metrics),
  ].filter((x): x is CubeFilter => x !== null);
  return {
    model_id: target.modelId,
    view: target.view,
    ...(overlay ? { overlay } : {}),
    ...(post ? { post } : {}),
    query: { dimensions, timeDimensions, measures, filters, order, limit: query.limit },
  } as NativeQueryRequest;
}


function hasRules(node: FilterGroupItem | undefined): boolean {
  if (!node) return false;
  if ("target" in node) return true;
  const children = (node as unknown as Record<string, FilterGroupItem[]>)[
    "and" in node ? "and" : "or"
  ];
  return (children ?? []).some(hasRules);
}




export function withDateZoom(
  target: CubeExplore,
  query: MetricQuery,
  zoom: { granularity?: string; xAxisFieldId?: string } | undefined,
): CubeExplore {
  if (!zoom?.granularity) return target;
  const frame = dateGranularityToTimeFrameMap[zoom.granularity as DateGranularity];
  if (!frame) throw notSupported(`日期缩放暂不支持该粒度：${zoom.granularity}`);
  const fieldId = zoom.xAxisFieldId ?? query.dimensions.find((id) => isTime(target, id));
  if (!fieldId || !isTime(target, fieldId)) return target;
  const name = fieldId.slice(target.view.length + 1);
  const table = target.explore.tables[target.view];
  const fields = new Map(target.fields);
  fields.set(fieldId, { ...memberRef(target, fieldId), granularity: frame.toLowerCase() });
  return {
    ...target,
    fields,
    explore: {
      ...target.explore,
      tables: {
        ...target.explore.tables,
        [target.view]: {
          ...table,
          dimensions: {
            ...table.dimensions,
            [name]: { ...table.dimensions[name], timeInterval: frame },
          },
        },
      },
    },
  };
}



export function totalsQuery(
  query: MetricQuery,
  target: CubeExplore,
  subtotalDimensions: string[] = [],
  fixedRanges?: Map<string, OverlayRange[]>,
): NativeQueryRequest {
  if (group(target, query.filters.metrics))
    throw notSupported("含指标筛选时合计不可算：筛选作用在分组之后，去掉分组结果就不同了");

  if (hasRules(query.filters.tableCalculations))
    throw notSupported("含表计算筛选时合计不可算：筛选作用在表计算之后，合计会把被筛掉的行算进去");
  return toNativeQuery(
    {
      ...query,
      dimensions: subtotalDimensions,
      sorts: [],
      filters: { dimensions: query.filters.dimensions },

      tableCalculations: [],
    },
    target,
    fixedRanges,
  );
}


export const tileFieldIds = (query: MetricQuery, explore: Explore) =>
  new Set([
    ...getAvailableFilterFieldIds(explore),
    ...(query.customDimensions ?? []).map(getItemId),
    ...(query.additionalMetrics ?? []).map(getItemId),
    ...(query.tableCalculations ?? []).map((c) => c.name),
  ]);









export function withDashboardFilters(
  tileUuid: string,
  filters: DashboardFilters,
  query: MetricQuery,
  explore: Explore,
): { query: MetricQuery; applied: DashboardFilters } {
  const available = tileFieldIds(query, explore);
  const forTile = getDashboardFiltersForTile(tileUuid, filters);
  const mapped = (rules: DashboardFilterRule[]) =>
    rules.filter((r) => {
      if (!r.tileTargets?.[tileUuid]) return false;
      if (!available.has(r.target.fieldId))
        throw lightdashError(
          "ParameterError",
          400,
          `看板筛选「${r.label || r.target.fieldId}」映射到的字段 ${r.target.fieldId} 不在这个图块里，请在筛选的图块设置里重新选择`,
        );
      return true;
    });
  const applied = {
    dimensions: mapped(forTile.dimensions),
    metrics: mapped(forTile.metrics),
    tableCalculations: mapped(forTile.tableCalculations),
  };
  return { query: addDashboardFiltersToMetricQuery(query, applied, explore), applied };
}


export function withDashboardSorts(
  query: MetricQuery,
  sorts: SortField[] | undefined,
): MetricQuery {
  const ids = new Set([
    ...query.dimensions,
    ...query.metrics,
    ...(query.tableCalculations ?? []).map((c) => c.name),
    ...(query.customDimensions ?? []).map(getItemId),
  ]);
  const valid = (sorts ?? []).filter((s) => ids.has(s.fieldId));
  return valid.length ? { ...query, sorts: valid } : query;
}
