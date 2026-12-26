import type { DatasetTableEntry } from "@/lib/contracts.gen";


export type WideChoice = number | "text";





export function wideDecimalColumn(message: string | null | undefined): string | null {
  if (!message) return null;
  const match =
    message.match(/列「(.+?)」(?:要 \d+ 位|保留 \d+ 位小数后仍放不下)/) ??
    message.match(/Column "(.+?)" (?:needs \d+ digits|still does not fit)/);
  return match ? match[1] : null;
}


export function withWideDecimal(
  entry: DatasetTableEntry,
  column: string,
  choice: WideChoice | null,
): DatasetTableEntry {
  if (entry.source.kind !== "sql" || !entry.source.query_context) return entry;
  const next = { ...(entry.source.wide_decimals ?? {}) };
  if (choice === null) delete next[column];
  else next[column] = choice;
  return { ...entry, source: { ...entry.source, wide_decimals: next } };
}
