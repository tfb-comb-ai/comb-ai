




import type { CubeTimeDimension, NativeQueryRequest, PerfFinding } from "@/lib/contracts.gen";


export const TRY_LIMIT = 5000;

const DEFAULT_LIMIT = 1000;

const GRANULARITIES = ["second", "minute", "hour", "day", "week", "month", "quarter", "year"];


export function coarser(granularity: string | null | undefined): string | null {
  const at = GRANULARITIES.indexOf(granularity ?? "");
  return at >= 0 && at < GRANULARITIES.length - 1 ? GRANULARITIES[at + 1] : null;
}






export const usesComputedColumns = (req: NativeQueryRequest): boolean =>
  !!(req.overlay || req.post || req.join);

const withTimeDimensions = (
  req: NativeQueryRequest,
  map: (item: CubeTimeDimension) => CubeTimeDimension,
): NativeQueryRequest => {
  const copy = structuredClone(req);
  copy.query.timeDimensions = (copy.query.timeDimensions ?? []).map(map);
  return copy;
};


export const timeRangeVariant = (
  req: NativeQueryRequest,
  dims: string[],
  range: [string, string],
): NativeQueryRequest =>
  withTimeDimensions(req, (item) =>
    dims.includes(item.dimension) ? { ...item, dateRange: [range[0], range[1]] } : item,
  );

export const limitVariant = (req: NativeQueryRequest, limit: number): NativeQueryRequest => {
  const copy = structuredClone(req);
  copy.query.limit = limit;
  return copy;
};

export const granularityVariant = (
  req: NativeQueryRequest,
  dim: string,
  granularity: string,
): NativeQueryRequest =>
  withTimeDimensions(req, (item) => (item.dimension === dim ? { ...item, granularity } : item));

const ymd = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;


export function defaultRange(today: Date = new Date()): [string, string] {
  const start = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate() + 1);
  return [ymd(start), ymd(today)];
}

export type TryPlan =
  | { kind: "time_range"; dims: string[]; range: [string, string] }
  | { kind: "limit"; limit: number }
  | { kind: "granularity"; dim: string; from: string; to: string };





export function tryPlanFor(
  finding: PerfFinding,
  req: NativeQueryRequest,
  today: Date = new Date(),
): TryPlan | null {
  const items = req.query.timeDimensions ?? [];
  if (finding.action === "try_time_range") {
    const listed = String(finding.params?.dimensions ?? "").split(",");
    const dims = items.map((item) => item.dimension).filter((name) => listed.includes(name));
    return dims.length ? { kind: "time_range", dims, range: defaultRange(today) } : null;
  }
  if (finding.action === "try_limit")
    return (req.query.limit ?? DEFAULT_LIMIT) > TRY_LIMIT
      ? { kind: "limit", limit: TRY_LIMIT }
      : null;
  if (finding.action === "try_granularity") {
    for (const item of items) {
      const to = coarser(item.granularity);
      if (item.granularity && to)
        return { kind: "granularity", dim: item.dimension, from: item.granularity, to };
    }
  }
  return null;
}

export function applyTry(req: NativeQueryRequest, plan: TryPlan): NativeQueryRequest {
  if (plan.kind === "time_range") return timeRangeVariant(req, plan.dims, plan.range);
  if (plan.kind === "limit") return limitVariant(req, plan.limit);
  return granularityVariant(req, plan.dim, plan.to);
}
