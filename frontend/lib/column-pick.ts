import type { ColumnCondition } from "@/lib/contracts.gen";








export type Picked =
  { mode: "all" } | { mode: "only"; values: string[] } | { mode: "except"; values: string[] };

export function pickedFrom(value?: ColumnCondition): Picked {
  if (value?.operator === "in") return { mode: "only", values: value.values ?? [] };
  if (value?.operator === "not_in") return { mode: "except", values: value.values ?? [] };
  return { mode: "all" };
}

export const isPicked = (picked: Picked, item: string) =>
  picked.mode === "all" ||
  (picked.mode === "only" ? picked.values.includes(item) : !picked.values.includes(item));

export function togglePicked(picked: Picked, item: string, checked: boolean): Picked {
  const rest = picked.mode === "all" ? [] : picked.values.filter((value) => value !== item);
  if (picked.mode === "only") return { mode: "only", values: checked ? [...rest, item] : rest };
  const except = checked ? rest : [...rest, item];
  return except.length ? { mode: "except", values: except } : { mode: "all" };
}


export function pickedCondition(column: string, picked: Picked): ColumnCondition | null {
  if (picked.mode === "except") return { column, operator: "not_in", values: picked.values };
  if (picked.mode === "only" && picked.values.length)
    return { column, operator: "in", values: picked.values };
  return null;
}
