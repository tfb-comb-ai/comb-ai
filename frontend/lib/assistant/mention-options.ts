import type { Mention, MentionKind } from "./mentions";





export type MentionGroupKey =
  "recent" | "data" | "reports" | "components" | "analyses" | "styles" | "skills" | "files";

export const GROUP_ORDER: MentionGroupKey[] = [
  "recent",
  "data",
  "reports",
  "components",
  "analyses",
  "styles",
  "skills",
  "files",
];

export type MentionOption = {

  key: string;
  mention?: Mention;

  action?: "upload";
  label: string;
  description?: string;
  swatches?: string[];
};

export type MentionGroup = { key: MentionGroupKey; options: MentionOption[] };

export const optionOf = (
  mention: Mention,
  extra: Omit<MentionOption, "key" | "mention" | "label"> = {},
): MentionOption => ({
  key: `${mention.kind}:${mention.id}`,
  mention,
  label: mention.label,
  ...extra,
});


const IDLE_LIMIT = 5;
const QUERY_LIMIT = 8;

const matches = (option: MentionOption, query: string) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [option.label, option.mention?.id ?? "", option.description ?? ""].some((text) =>
    text.toLowerCase().includes(q),
  );
};





export function buildMentionGroups(
  sources: Partial<Record<Exclude<MentionGroupKey, "recent">, MentionOption[]>>,
  recent: Mention[],
  query: string,
): MentionGroup[] {
  const limit = query.trim() ? QUERY_LIMIT : IDLE_LIMIT;
  const known = new Map<string, MentionOption>();
  for (const list of Object.values(sources)) for (const o of list ?? []) known.set(o.key, o);
  const recentOptions = recent.flatMap((m) => {
    const key = `${m.kind}:${m.id}`;

    return m.kind === "file" || m.kind === "element" || m.kind === "office" || m.kind === "snippet"
      ? []
      : [known.get(key) ?? optionOf(m)];
  });
  const shownRecent = new Set(recentOptions.filter((o) => matches(o, query)).map((o) => o.key));
  const groups: MentionGroup[] = [];
  for (const key of GROUP_ORDER) {
    const all = key === "recent" ? recentOptions : (sources[key] ?? []);
    const options = all.filter(
      (o) =>
        o.action === "upload" ||
        (matches(o, query) && (key === "recent" || !shownRecent.has(o.key))),
    );
    const actions = options.filter((o) => o.action);
    const rest = options.filter((o) => !o.action).slice(0, limit);
    if (actions.length + rest.length) groups.push({ key, options: [...actions, ...rest] });
  }
  return groups;
}

export const flatOptions = (groups: MentionGroup[]) => groups.flatMap((g) => g.options);



const RECENT_KEY = "assistant.mentions.recent.v1";
const MAX_RECENT = 6;
const REMEMBERED = new Set<MentionKind>([
  "semantic_model",
  "view",
  "dataset",
  "chart",
  "dashboard",
  "dataapp",
  "component",
  "style",
  "analysis",
  "template",
  "skill",
]);

export function readRecent(): Mention[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((m) =>
      m &&
      typeof m === "object" &&
      typeof m.kind === "string" &&
      REMEMBERED.has(m.kind) &&
      typeof m.id === "string" &&
      typeof m.label === "string"
        ? [{ kind: m.kind as MentionKind, id: m.id, label: m.label }]
        : [],
    );
  } catch {
    return [];
  }
}

export function rememberRecent(mention: Mention, list: Mention[] = readRecent()): Mention[] {
  if (!REMEMBERED.has(mention.kind)) return list;
  const next = [
    mention,
    ...list.filter((m) => m.kind !== mention.kind || m.id !== mention.id),
  ].slice(0, MAX_RECENT);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {

  }
  return next;
}
