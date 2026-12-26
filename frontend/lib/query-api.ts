





import type { CubeFilter, NativeQueryRequest } from "./contracts.gen";
import { pgIdent } from "./model-access";


export function publicRequest(request: NativeQueryRequest) {
  const { release_id: _release, snapshot_set_id: _snapshot, cursor: _cursor, ...rest } = request;
  return rest;
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const literal = (value: string) => (/^-?\d+(\.\d+)?$/.test(value) ? value : quote(value));

const COMPARE: Record<string, string> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };
const DATE_COMPARE: Record<string, string> = {
  beforeDate: "<",
  beforeOrOnDate: "<=",
  afterDate: ">",
  afterOrOnDate: ">=",
};


function condition(filter: CubeFilter, column: (member: string) => string): string | null {
  const group = filter.and ?? filter.or;
  if (group) {
    const parts = group.map((item) => condition(item, column));
    if (parts.some((p) => p === null)) return null;
    return `(${parts.join(filter.and ? " AND " : " OR ")})`;
  }
  if (!filter.member || !filter.operator) return null;
  const col = column(filter.member);
  const values = filter.values ?? [];
  switch (filter.operator) {
    case "equals":
      return values.length === 1
        ? `${col} = ${literal(values[0]!)}`
        : `${col} IN (${values.map(literal).join(", ")})`;
    case "notEquals":
      return values.length === 1
        ? `${col} <> ${literal(values[0]!)}`
        : `${col} NOT IN (${values.map(literal).join(", ")})`;
    case "contains":
    case "notContains": {
      const like = filter.operator === "contains" ? "LIKE" : "NOT LIKE";
      const parts = values.map((v) => `${col} ${like} ${quote(`%${v}%`)}`);
      return parts.length > 1
        ? `(${parts.join(filter.operator === "contains" ? " OR " : " AND ")})`
        : (parts[0] ?? null);
    }
    case "set":
      return `${col} IS NOT NULL`;
    case "notSet":
      return `${col} IS NULL`;
    case "inDateRange":
      return values.length === 2
        ? `${col} >= ${quote(values[0]!)} AND ${col} <= ${quote(values[1]!)}`
        : null;
    default:
      if (COMPARE[filter.operator] && values.length === 1)
        return `${col} ${COMPARE[filter.operator]} ${literal(values[0]!)}`;
      if (DATE_COMPARE[filter.operator] && values.length === 1)
        return `${col} ${DATE_COMPARE[filter.operator]} ${quote(values[0]!)}`;
      return null;
  }
}






export function toPgSql(request: NativeQueryRequest): string | null {
  if (request.overlay || request.post || request.join) return null;
  const q = request.query;
  if (q.segments?.length) return null;
  const short = (member: string) => pgIdent(member.split(".").slice(1).join(".") || member);
  const measures = new Set(q.measures ?? []);
  const column = (member: string) =>
    measures.has(member) ? `MEASURE(${short(member)})` : short(member);
  const where: string[] = [];
  const having: string[] = [];
  for (const filter of q.filters ?? []) {
    const text = condition(filter, column);
    if (text === null) return null;
    (filter.member && measures.has(filter.member) ? having : where).push(text);
  }
  const select: string[] = [];
  const keys: string[] = [];
  for (const dimension of q.dimensions ?? []) {
    keys.push(dimension);
    select.push(short(dimension));
  }
  for (const time of q.timeDimensions ?? []) {
    const col = short(time.dimension);
    if (time.granularity) {
      keys.push(time.dimension);
      select.push(`DATE_TRUNC('${time.granularity}', ${col})`);
    }
    if (Array.isArray(time.dateRange) && time.dateRange.length === 2)
      where.push(
        `${col} >= ${quote(time.dateRange[0]!)} AND ${col} <= ${quote(time.dateRange[1]!)}`,
      );
    else if (time.dateRange) return null;
  }
  const groups = keys.length;
  for (const measure of q.measures ?? []) {
    keys.push(measure);
    select.push(`MEASURE(${short(measure)})`);
  }
  const lines = [`SELECT ${select.join(", ")}`, `FROM ${pgIdent(request.view)}`];
  if (where.length) lines.push(`WHERE ${where.join(" AND ")}`);
  if (groups && measures.size)
    lines.push(`GROUP BY ${Array.from({ length: groups }, (_, i) => i + 1).join(", ")}`);
  if (having.length) lines.push(`HAVING ${having.join(" AND ")}`);
  const order = (q.order ?? []).map((entry) => {
    const [member, direction] = entry as [string, string];
    const at = keys.indexOf(member);
    return `${at >= 0 ? at + 1 : short(member)} ${direction.toUpperCase()}`;
  });
  if (order.length) lines.push(`ORDER BY ${order.join(", ")}`);
  if (q.limit) lines.push(`LIMIT ${q.limit}`);
  return `${lines.join("\n")};`;
}
