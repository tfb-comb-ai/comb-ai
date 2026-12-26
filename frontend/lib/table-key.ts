






import type { DatasetSpec } from "@/lib/contracts.gen";

type KeyedSpec = Pick<DatasetSpec, "columns" | "primary_key">;


export function toggleKey(spec: KeyedSpec, column: string, on: boolean): KeyedSpec {
  const current = spec.primary_key ?? [];
  const primary_key = on
    ? current.includes(column)
      ? current
      : [...current, column]
    : current.filter((key) => key !== column);
  return {
    primary_key,
    columns: spec.columns.map((c) => (c.column === column ? { ...c, nullable: !on } : c)),
  };
}


export function incrementalAllowed(primaryKey: string[] | undefined | null): boolean {
  return Array.isArray(primaryKey) && primaryKey.length > 0;
}
