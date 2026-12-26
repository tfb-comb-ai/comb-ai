import { translate } from "@/i18n/runtime";
import type { DatasetTableEntry } from "@/lib/contracts.gen";








export type TableMode = "stored" | "asset" | "direct" | "unstored";

export type StorageMode = NonNullable<DatasetTableEntry["storage_mode"]>;

const onConnection = (entry: DatasetTableEntry) =>
  entry.source.kind === "sql" && !!entry.source.query_context;

export function tableMode(entry: DatasetTableEntry): TableMode {
  if (entry.storage_mode === "materialized") return "stored";
  if (entry.source.kind === "table_asset") return "asset";
  return onConnection(entry) ? "direct" : "unstored";
}


export function storageOptions(entry: DatasetTableEntry): StorageMode[] {
  if (entry.source.kind === "table_asset") return [];
  return onConnection(entry) ? ["materialized", "query_ref"] : ["materialized"];
}


export function storageText(
  entry: DatasetTableEntry,
  mode: StorageMode,
): { label: string; hint: string } {
  if (mode === "materialized")
    return { label: translate("host:m_f17ca70722df"), hint: translate("host:m_ca088682332e") };
  if (onConnection(entry))
    return { label: translate("host:m_1c5354da9bf0"), hint: translate("host:m_71f893e8bc4c") };
  if (entry.source.kind === "table_asset")
    return { label: translate("host:m_b9cedf52add8"), hint: "" };
  return { label: translate("host:m_5bca82beaf6b"), hint: "" };
}


export function modeLabel(entry: DatasetTableEntry): string {
  const mode = tableMode(entry);
  if (mode === "direct") return translate("host:m_1c5354da9bf0");
  if (mode === "unstored") return translate("host:m_27ed8c7a267a");
  return translate("host:m_f17ca70722df");
}


export function initialStorage(entry: DatasetTableEntry): StorageMode | null {
  return (entry.columns ?? []).length > 0 ? (entry.storage_mode ?? null) : null;
}





export function builderStorage(
  entry: DatasetTableEntry,
  picked: StorageMode | null,
): { options: StorageMode[]; mode: StorageMode | null } {
  const existing = initialStorage(entry);
  const options = [...new Set([...storageOptions(entry), ...(existing ? [existing] : [])])];
  if (options.length === 1) return { options, mode: options[0] };
  return { options, mode: picked && options.includes(picked) ? picked : null };
}





export function missingConnection(
  entry: DatasetTableEntry,
  usable: { spec: { id: string; enabled?: boolean | null } }[] | undefined,
): string | null {
  if (entry.source.kind !== "sql" || !entry.source.query_context || !usable) return null;
  const id = entry.source.query_context.connection_id;
  return usable.some((c) => c.spec.id === id && c.spec.enabled !== false) ? null : id;
}
