





export type PickerPerson = {
  user_id: string;
  display_name: string;
  code?: string;
  email?: string;

  sources?: string[];
  enabled?: boolean;
};


export const fromOption = (o: {
  id: string;
  name: string;
  code?: string;
  email?: string;
}): PickerPerson => ({ user_id: o.id, display_name: o.name, code: o.code, email: o.email });


export const fromUser = (u: {
  id: string;
  code?: string | null;
  email?: string | null;
  display_name?: string | null;
  enabled?: boolean;
}): PickerPerson => ({
  user_id: u.id,
  display_name: u.display_name || u.code || u.id,
  code: u.code ?? "",
  email: u.email ?? "",
  enabled: u.enabled,
});

const fields = (p: PickerPerson) => {
  const email = p.email ?? "";
  return [p.display_name, p.code ?? "", email, email.split("@", 1)[0]];
};


export function matchRank(p: PickerPerson, query: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  if (p.user_id.toLowerCase() === q) return 0;
  let best: number | null = null;
  for (const raw of fields(p)) {
    const v = raw.toLowerCase();
    if (!v) continue;
    const rank = v === q ? 0 : v.startsWith(q) ? 1 : v.includes(q) ? 2 : null;
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}


export function filterPeople(people: PickerPerson[], query: string, limit = 100): PickerPerson[] {
  const collator = new Intl.Collator(undefined, { sensitivity: "base" });
  return people
    .map((p) => ({ p, r: matchRank(p, query) }))
    .filter((x): x is { p: PickerPerson; r: number } => x.r !== null)
    .sort((a, b) => a.r - b.r || collator.compare(a.p.display_name, b.p.display_name))
    .slice(0, limit)
    .map((x) => x.p);
}


export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim().toLowerCase();
  const at = q ? text.toLowerCase().indexOf(q) : -1;
  if (at < 0) return [{ text, hit: false }];
  return [
    { text: text.slice(0, at), hit: false },
    { text: text.slice(at, at + q.length), hit: true },
    { text: text.slice(at + q.length), hit: false },
  ].filter((part) => part.text);
}


export const secondaryLine = (p: PickerPerson) => p.email || p.code || "";
