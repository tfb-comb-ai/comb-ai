import { DEFAULT_TENANT } from "@/lib/settings-navigation";







const EDIT_LEVEL = ["code.edit", "code.review", "code.admin"];

export function canAnalyze(
  me: { role?: string; tenant_id?: string } | undefined,
  space: { permissions?: readonly string[] } | undefined,
): boolean {
  if (!me || me.tenant_id !== DEFAULT_TENANT) return false;
  if (me.role === "admin") return true;
  return !!space?.permissions?.some((action) => EDIT_LEVEL.includes(action));
}
