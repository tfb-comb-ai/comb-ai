




export function needsTeamSpaceNotice(input: {
  role: string | undefined;
  spaces: { kind: string }[] | undefined;
  loading: boolean;
}): boolean {
  if (input.loading || !input.spaces || !input.role) return false;
  if (input.role === "admin") return false;
  return !input.spaces.some((space) => space.kind === "team");
}


export function accountSummary(
  account: { display_name?: string | null; code: string; email?: string | null },
  labels: { name: string; code: string; email: string },
): string {
  return [
    `${labels.name}：${account.display_name || account.code}`,
    `${labels.code}：${account.code}`,
    account.email ? `${labels.email}：${account.email}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
