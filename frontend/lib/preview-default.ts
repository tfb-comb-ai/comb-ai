import type { DatasetTableEntry } from "@/lib/contracts.gen";
import { tableMode } from "@/lib/table-mode";


const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );


const calculation = (entry: DatasetTableEntry) =>
  stable({
    source: entry.source,
    prep_steps: entry.prep_steps ?? [],
    storage_mode: entry.storage_mode ?? "query_ref",
    columns: (entry.columns ?? []).map(
      ({ label: _l, description: _d, localizations: _t, ...rest }) => rest,
    ),
  });








export function previewDefault(
  entry: DatasetTableEntry,
  built: DatasetTableEntry | undefined,
  used: { note?: string | null } | undefined,
): "version" | "run" {
  if (tableMode(entry) !== "stored" || !used || used.note || !built) return "run";
  return calculation(entry) === calculation(built) ? "version" : "run";
}
