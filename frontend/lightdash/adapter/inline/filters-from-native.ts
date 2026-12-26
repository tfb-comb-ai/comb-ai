




import { FilterOperator, type Filters } from "@lightdash/common";
import type { CubeExplore } from "../cube/explore";

type Node = { member?: string; operator?: string; values?: unknown[]; and?: Node[]; or?: Node[] };
type Rule = { id: string; target: { fieldId: string }; operator: string; values?: unknown[] };
type Group = { id: string; and?: (Rule | Group)[]; or?: (Rule | Group)[] };

const OPERATORS: Record<string, FilterOperator> = {
  equals: FilterOperator.EQUALS,
  notEquals: FilterOperator.NOT_EQUALS,
  contains: FilterOperator.INCLUDE,
  notContains: FilterOperator.NOT_INCLUDE,
  startsWith: FilterOperator.STARTS_WITH,
  endsWith: FilterOperator.ENDS_WITH,
  lt: FilterOperator.LESS_THAN,
  lte: FilterOperator.LESS_THAN_OR_EQUAL,
  gt: FilterOperator.GREATER_THAN,
  gte: FilterOperator.GREATER_THAN_OR_EQUAL,
  set: FilterOperator.NOT_NULL,
  notSet: FilterOperator.NULL,
};
const DATE_OPERATORS: Record<string, FilterOperator> = {
  inDateRange: FilterOperator.IN_BETWEEN,
  notInDateRange: FilterOperator.NOT_IN_BETWEEN,
  beforeDate: FilterOperator.LESS_THAN,
  beforeOrOnDate: FilterOperator.LESS_THAN_OR_EQUAL,
  afterDate: FilterOperator.GREATER_THAN,
  afterOrOnDate: FilterOperator.GREATER_THAN_OR_EQUAL,
};
const NO_VALUES = new Set<FilterOperator>([FilterOperator.NULL, FilterOperator.NOT_NULL]);

export function filtersFromNative(
  filters: unknown[],
  target: CubeExplore,
): { filters: Filters; dropped: number } {

  const fields = new Map<string, { id: string; kind: "dimension" | "measure"; time: boolean }>();
  for (const [id, ref] of target.fields) {
    if (ref.granularity && ref.granularity !== "day") continue;
    const known = fields.get(ref.member);
    const time = Boolean(ref.granularity);

    if (!known || (time && !known.time)) fields.set(ref.member, { id, kind: ref.kind, time });
  }
  let counter = 0;
  const next = (prefix: string) => `${prefix}${++counter}`;
  let dropped = 0;

  const convert = (node: Node): { item: Rule | Group; kind: "dimension" | "measure" } | null => {
    const children = node.and ?? node.or;
    if (children) {
      const items = children.map(convert);
      const kept = items.filter((x): x is NonNullable<typeof x> => x !== null);
      if (!kept.length) return null;
      const kind = kept.some((x) => x.kind === "measure") ? "measure" : "dimension";
      const list = kept.map((x) => x.item);
      return { item: { id: next("g"), ...(node.and ? { and: list } : { or: list }) }, kind };
    }
    const field = node.member ? fields.get(node.member) : undefined;
    const op = node.operator
      ? ((field?.time ? DATE_OPERATORS[node.operator] : undefined) ?? OPERATORS[node.operator])
      : undefined;
    if (!field || !op) {
      dropped += 1;
      return null;
    }
    const values = NO_VALUES.has(op)
      ? undefined
      : (node.values ?? []).map((v) => (field.time && typeof v === "string" ? v.slice(0, 10) : v));
    return {
      item: {
        id: next("r"),
        target: { fieldId: field.id },
        operator: op,
        ...(values ? { values } : {}),
      },
      kind: field.kind,
    };
  };

  const dimensions: (Rule | Group)[] = [];
  const metrics: (Rule | Group)[] = [];
  for (const raw of filters) {
    const converted = convert(raw as Node);
    if (converted) (converted.kind === "measure" ? metrics : dimensions).push(converted.item);
  }
  const out: Filters = {};
  if (dimensions.length) out.dimensions = { id: "dimensions", and: dimensions } as never;
  if (metrics.length) out.metrics = { id: "metrics", and: metrics } as never;
  return { filters: out, dropped };
}
