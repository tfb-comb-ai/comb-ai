import type { NativeQueryResult, QueryResult } from "@/lib/contracts.gen";


type ResultColumn = QueryResult["columns"][number];







type Group = "dimensions" | "timeDimensions" | "measures";
const GROUPS: Group[] = ["dimensions", "timeDimensions", "measures"];

type Member = { title?: string; shortTitle?: string; type?: string };

const COLUMN_TYPE: Record<string, ResultColumn["type"]> = {
  number: "decimal",
  time: "timestamp",
  boolean: "boolean",
  string: "string",
};

function membersOf(annotation: Record<string, unknown>, group: Group): Record<string, Member> {
  const value = annotation[group];
  return value && typeof value === "object" ? (value as Record<string, Member>) : {};
}

type Computed = { name: string; label?: string };





function computedMembers(request: unknown): Map<string, string> {
  const source = (request ?? {}) as {
    view?: string;
    overlay?: { measures?: Computed[] };
    post?: { calculations?: Computed[] };
  };
  const found = new Map<string, string>();
  for (const m of source.overlay?.measures ?? [])
    found.set(`${source.view}.${m.name}`, m.label || m.name);
  for (const c of source.post?.calculations ?? []) found.set(c.name, c.label || c.name);
  return found;
}

export function nativeToQueryResult(result: NativeQueryResult, request?: unknown): QueryResult {
  const annotation = result.annotation ?? {};
  const computed = computedMembers(request);
  const info = new Map<string, { group: Group; member: Member }>();
  for (const group of GROUPS) {
    for (const [name, member] of Object.entries(membersOf(annotation, group))) {
      info.set(name, { group, member });
    }
  }

  const rows = result.data ?? [];
  const names = rows.length > 0 ? Object.keys(rows[0]) : [...info.keys()];

  const columns: ResultColumn[] = names.map((name) => {
    const label = computed.get(name);
    if (label !== undefined) return { name, label, type: "decimal", role: "metric" };
    const found = info.get(name);
    const isMetric = found?.group === "measures";
    const type: ResultColumn["type"] = isMetric
      ? "decimal"
      : found?.group === "timeDimensions"
        ? "timestamp"
        : (COLUMN_TYPE[found?.member.type ?? "string"] ?? "string");
    return {
      name,
      label: found?.member.title ?? found?.member.shortTitle ?? name,
      type,
      role: isMetric ? "metric" : "dimension",
    };
  });

  return {
    columns,
    rows: rows.map((row) => names.map((name) => (name in row ? (row[name] as unknown) : null))),
    version: result.release_id,
    execution_time_ms: 0,
  } as QueryResult;
}






const COMPARE_PERCENT = ["x_c1", "x_c2"];
const RATIO_PERCENT = ["x_c13", "x_c14"];

export function comparePercentColumns(request: unknown): Set<string> {
  const overlay = (request as { overlay?: { measures?: Computed[] } } | undefined)?.overlay;
  const names = new Set((overlay?.measures ?? []).map((m) => m.name));
  if (names.has("x_n1")) return new Set(RATIO_PERCENT);
  if (names.has("x_cur")) return new Set(COMPARE_PERCENT);
  return new Set();
}





export function percentColumns(result: NativeQueryResult, request?: unknown): Set<string> {
  const out = new Set<string>();
  for (const [name, member] of Object.entries(membersOf(result.annotation ?? {}, "measures"))) {
    if ((member as { format?: unknown }).format === "percent") out.add(name);
  }
  const percent = comparePercentColumns(request);
  const post = (request as { post?: { calculations?: Computed[] } } | undefined)?.post;
  for (const c of post?.calculations ?? []) {
    if (percent.has(c.name)) out.add(c.name);
  }
  return out;
}



export function joinUnmatched(
  result: NativeQueryResult,
): { count: number; examples: string } | null {
  const stats = result.join_stats;
  if (!stats || !(Number(stats.unmatched) > 0)) return null;
  const examples = (stats.unmatched_examples ?? [])
    .map((example) =>
      Object.values(example)
        .map((value) => String(value ?? ""))
        .join(" / "),
    )
    .join("、");
  return { count: Number(stats.unmatched), examples };
}
