




export type GroupMemberStatus = "member" | "synced" | "joining" | "leaving";

export function groupMemberStatus(
  id: string,
  selected: readonly string[],
  server?: { member_ids: readonly string[]; synced_member_ids?: readonly string[] | null },
): GroupMemberStatus | null {
  const picked = selected.includes(id);
  if (!server) return null;

  if (server.synced_member_ids?.includes(id)) return "synced";
  const inGroup = server.member_ids.includes(id);
  if (inGroup) return picked ? "member" : "leaving";
  return picked ? "joining" : null;
}
