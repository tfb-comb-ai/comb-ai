import type { UserSummary } from "@/lib/contracts.gen";

type Account = Pick<UserSummary, "can_change_password" | "has_password" | "identities">;






export function ownPasswordEntry(
  account: Account,
): { kind: "change" } | { kind: "sso"; providers: string } {
  if (account.can_change_password) return { kind: "change" };
  const names = [...new Set((account.identities ?? []).map((i) => i.provider_label))];
  return { kind: "sso", providers: names.join("、") || "SSO" };
}


export function resetOpensPasswordLogin(user: Account | null): boolean {
  return !!user && !user.has_password && (user.identities ?? []).length > 0;
}
