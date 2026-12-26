import { translate } from "@/i18n/runtime";
import type { QueryResult } from "./contracts.gen";
export function appendPage(previous: QueryResult, next: QueryResult): QueryResult {
  if (
    previous.version !== next.version ||
    previous.semantic_revision !== next.semantic_revision ||
    JSON.stringify(previous.columns) !== JSON.stringify(next.columns)
  )
    throw new Error(translate("host:m_d60fc315e150"));
  return { ...next, rows: [...previous.rows, ...next.rows] };
}
export function plotData(result: QueryResult, dimension: string, metric: string) {
  if (result.next_cursor) throw new Error(translate("host:m_afab2a2b924c"));
  const x = result.columns.findIndex((c) => c.name === dimension),
    y = result.columns.findIndex((c) => c.name === metric);
  if (x < 0 || y < 0) throw new Error(translate("host:m_3538f660197b"));
  const seen = new Set<string>();
  return result.rows.map((row) => {
    const label = String(row[x] ?? translate("host:m_756762e293f2"));
    if (seen.has(label)) throw new Error(translate("host:m_e19511b205da"));
    seen.add(label);
    const exact = row[y] == null ? null : String(row[y]);
    const value = exact === null ? null : Number(exact);
    if (value !== null && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER))
      throw new Error(translate("host:m_76df040d7b01"));
    return { label, value, exact };
  });
}
