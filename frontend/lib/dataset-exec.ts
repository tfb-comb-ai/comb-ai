"use client";






import { useSpace } from "@/components/space-provider";
import { translate } from "@/i18n/runtime";
import { useWhoAmI } from "@/lib/hooks";

export type DatasetAction = "preview" | "run" | "publish" | "schedule";

export function canDataset(
  role: string | undefined,
  permissions: readonly string[] | undefined,
  action: DatasetAction,
): boolean {
  if (role === "admin") return true;
  const granted = new Set(permissions ?? []);
  return granted.has(`datasets.${action}`) || (action === "preview" && granted.has("datasets.run"));
}


export const datasetPermissionHint = (action: "preview" | "run"): string =>
  action === "preview"
    ? translate("host:m_5b28757f8aa7")
    : translate("host:m_58639aa0aa04");


export function useDatasetExec(spaceId?: string | null): (action: DatasetAction) => boolean {
  const who = useWhoAmI();
  const { current, spaces } = useSpace();
  const space = spaceId ? spaces.find((s) => s.id === spaceId) : current;
  return (action) => canDataset(who.data?.role, space?.permissions, action);
}
