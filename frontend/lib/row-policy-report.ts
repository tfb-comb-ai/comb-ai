import type { MatchedPerson, UnmatchedPerson } from "@/lib/contracts.gen";





export type ReportTree = {
  matched: MatchedPerson[];
  outside: MatchedPerson[];
  unmatched: { reason: string; people: UnmatchedPerson[] }[];
};

const hit = (q: string, ...texts: (string | undefined)[]) =>
  texts.some((t) => (t ?? "").toLowerCase().includes(q));


export function reportTree(
  matched: MatchedPerson[],
  unmatched: UnmatchedPerson[],
  query: string,
): ReportTree {
  const q = query.trim().toLowerCase();
  const people = q ? matched.filter((p) => hit(q, p.name, p.code, p.email, ...p.values)) : matched;
  const missed = q ? unmatched.filter((p) => hit(q, p.user, ...p.values)) : unmatched;
  const groups = new Map<string, UnmatchedPerson[]>();
  for (const p of missed) groups.set(p.reason, [...(groups.get(p.reason) ?? []), p]);
  const outside = (p: MatchedPerson) => p.member === false && !p.client;
  return {
    matched: people.filter((p) => !outside(p)),
    outside: people.filter(outside),
    unmatched: [...groups].map(([reason, items]) => ({ reason, people: items })),
  };
}
