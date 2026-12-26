



export type SessionBucket = "proposals" | "today" | "week" | "earlier";

export function groupSessionsByTime<T extends { last_message_at: string; origin?: string | null }>(
  sessions: T[],
  now: Date,
): { key: SessionBucket; sessions: T[] }[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const buckets: Record<SessionBucket, T[]> = { proposals: [], today: [], week: [], earlier: [] };
  for (const session of sessions) {
    if (session.origin === "office_mcp" || session.origin === "mcp") {
      buckets.proposals.push(session);
      continue;
    }
    const at = new Date(session.last_message_at).getTime();
    if (at >= startOfToday) buckets.today.push(session);
    else if (at >= startOfWeek) buckets.week.push(session);
    else buckets.earlier.push(session);
  }
  return (["proposals", "today", "week", "earlier"] as const)
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, sessions: buckets[key] }));
}
