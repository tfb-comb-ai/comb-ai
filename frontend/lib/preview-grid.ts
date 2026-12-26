import type { ColumnCondition } from "@/lib/contracts.gen";






export interface GridSort {
  column: string;
  descending: boolean;
}

export function rowsQuery(
  page: number,
  pageSize: number,
  sort: GridSort | null,
  filters: ColumnCondition[],
): URLSearchParams {
  const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (sort) {
    query.set("sort", sort.column);
    query.set("direction", sort.descending ? "desc" : "asc");
  }
  if (filters.length) query.set("filters", JSON.stringify(filters));
  return query;
}

export function valuesQuery(column: string, search: string, limit = 200): URLSearchParams {
  return new URLSearchParams({ column, search, limit: String(limit) });
}


export function nextSort(current: GridSort | null, column: string): GridSort | null {
  if (current?.column !== column) return { column, descending: false };
  return current.descending ? null : { column, descending: true };
}


export function withFilter(
  filters: ColumnCondition[],
  column: string,
  next: ColumnCondition | null,
): ColumnCondition[] {
  return [...filters.filter((f) => f.column !== column), ...(next ? [next] : [])];
}
