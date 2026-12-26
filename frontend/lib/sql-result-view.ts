import type { ColumnCondition, SqlResult } from "@/lib/contracts.gen";

export function resultColumnKey(result: SqlResult, index: number): string {
  const name = result.columns[index].name;
  return result.columns.findIndex((column) => column.name === name) === index
    ? name
    : `${name} #${index + 1}`;
}

function compare(a: unknown, b: unknown, type: string): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : -1) : 1;
  if (type === "decimal" || type === "integer") {
    const left = String(a),
      right = String(b);
    const decimal = /^(-?)(\d+)(?:\.(\d+))?$/;
    const x = decimal.exec(left),
      y = decimal.exec(right);
    if (x && y) {
      const scale = Math.max(x[3]?.length ?? 0, y[3]?.length ?? 0);
      const toBigInt = (parts: RegExpExecArray) =>
        BigInt(`${parts[1]}${parts[2]}${(parts[3] ?? "").padEnd(scale, "0")}`);
      const difference = toBigInt(x) - toBigInt(y);
      return difference < 0n ? -1 : difference > 0n ? 1 : 0;
    }
  }
  if (type === "float") return Math.sign(Number(a) - Number(b));
  if (type === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: false });
}

function matches(value: unknown, filter: ColumnCondition, type: string): boolean {
  const operator = filter.operator ?? "eq";
  if (operator === "is_null") return value == null;
  if (operator === "not_null") return value != null;

  if (operator === "not_in" && value == null) return true;
  if (value == null) return false;
  const values = filter.values ?? [];
  if (operator === "like")
    return String(value)
      .toLocaleLowerCase()
      .includes((values[0] ?? "").toLocaleLowerCase());
  if (operator === "in") return values.includes(String(value));
  if (operator === "not_in") return !values.includes(String(value));
  const first = compare(value, values[0], type);
  switch (operator) {
    case "eq":
      return first === 0;
    case "ne":
      return first !== 0;
    case "gt":
      return first > 0;
    case "gte":
      return first >= 0;
    case "lt":
      return first < 0;
    case "lte":
      return first <= 0;
    case "between":
      return first >= 0 && compare(value, values[1], type) <= 0;
    default:
      return false;
  }
}

export function viewSqlRows(
  result: SqlResult,
  filters: ColumnCondition[],
  sort: { column: string; descending: boolean } | null,
): unknown[][] {
  const keys = result.columns.map((_, index) => resultColumnKey(result, index));
  const visible = result.rows.filter((row) =>
    filters.every((filter) => {
      const index = keys.indexOf(filter.column);
      return index >= 0 && matches(row[index], filter, result.columns[index].type);
    }),
  );
  if (!sort) return visible;
  const index = keys.indexOf(sort.column);
  if (index < 0) return visible;
  const direction = sort.descending ? -1 : 1;
  return [...visible].sort(
    (a, b) => direction * compare(a[index], b[index], result.columns[index].type),
  );
}
