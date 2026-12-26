






export const MAX_SYNONYMS = 10;
export const MAX_SYNONYM_LENGTH = 30;

type WithMeta = { meta?: unknown; [key: string]: unknown };

const metaOf = (item: WithMeta): Record<string, unknown> =>
  item.meta && typeof item.meta === "object" && !Array.isArray(item.meta)
    ? (item.meta as Record<string, unknown>)
    : {};


export function synonymsOf(item: WithMeta): string[] {
  const raw = metaOf(item).synonyms;
  if (!Array.isArray(raw) || !raw.every((v) => typeof v === "string")) return [];
  return normalizeSynonyms(raw as string[]);
}


export function normalizeSynonyms(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = value.trim();
    const key = text.toLowerCase();
    if (!text || text.length > MAX_SYNONYM_LENGTH || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out.slice(0, MAX_SYNONYMS);
}


export function splitSynonyms(text: string): string[] {
  return text.split(/[,，、;；\n]/);
}


export function withSynonyms(
  item: WithMeta,
  values: string[],
): { meta: Record<string, unknown> | undefined } {
  const next: Record<string, unknown> = { ...metaOf(item) };
  const list = normalizeSynonyms(values);
  if (list.length) next.synonyms = list;
  else delete next.synonyms;
  return { meta: Object.keys(next).length ? next : undefined };
}


export function synonymHit(item: WithMeta, q: string): boolean {
  return synonymsOf(item).some((s) => s.toLowerCase().includes(q));
}
