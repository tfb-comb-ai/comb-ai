import type { ChatContextItem } from "@/lib/assistant.gen";













export const MENTION_KINDS = [

  "semantic_model",
  "view",
  "dataset",
  "chart",
  "dashboard",
  "dataapp",
  "artifact",

  "element",

  "office",

  "snippet",

  "component",
  "style",
  "analysis",
  "template",

  "skill",
  "file",
] as const;
export type MentionKind = (typeof MENTION_KINDS)[number];
export type Mention = { kind: MentionKind; id: string; label: string };

const KNOWN = new Set<string>(MENTION_KINDS);
export const isMentionKind = (kind: string): kind is MentionKind => KNOWN.has(kind);


export const CONTEXT_KINDS = new Set<MentionKind>([
  "semantic_model",
  "view",
  "dataset",
  "chart",
  "dashboard",
  "dataapp",
  "artifact",
]);

const escapeLabel = (label: string) => label.replace(/[\\[\]]/g, "\\$&");
const escapeId = (id: string) => id.replace(/[\\()]/g, "\\$&");
const unescape = (value: string) => value.replace(/\\([\s\S])/g, "$1");

const escapeText = (text: string) => text.replace(/@(?=[\\[])/g, "@\\");
const unescapeText = (text: string) => text.replace(/@\\([\\[])/g, "@$1");

export const markOf = (m: Mention) => `@[${escapeLabel(m.label)}](${m.kind}:${escapeId(m.id)})`;

const MARK = /@\[((?:\\[\s\S]|[^\\\]])*)\]\(([a-z_]+):((?:\\[\s\S]|[^\\)])*)\)/g;

export type Segment = { type: "text"; text: string } | { type: "mention"; mention: Mention };





export function parseMarked(text: string): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  let pending = "";
  const flush = () => {
    if (pending) out.push({ type: "text", text: unescapeText(pending) });
    pending = "";
  };
  for (const match of text.matchAll(MARK)) {
    const start = match.index ?? 0;

    const [whole, label, kind, id] = match;
    pending += text.slice(at, start);
    at = start + whole.length;
    if (!isMentionKind(kind!)) {
      pending += whole;
      continue;
    }
    flush();
    out.push({ type: "mention", mention: { kind, id: unescape(id!), label: unescape(label!) } });
  }
  pending += text.slice(at);
  flush();
  return out;
}

export const mentionsIn = (text: string): Mention[] =>
  parseMarked(text).flatMap((s) => (s.type === "mention" ? [s.mention] : []));


export const plainText = (text: string): string =>
  parseMarked(text)
    .map((s) => (s.type === "text" ? s.text : `「${s.mention.label}」`))
    .join("");

export const hasMentions = (text: string) => mentionsIn(text).length > 0;



type Json = { type: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] };
export type EditorDoc = { type: "doc"; content: Json[] };


export function docToMarked(doc: Json): string {
  const inline = (node: Json): string => {
    if (node.type === "text") return escapeText(node.text ?? "");
    if (node.type === "hardBreak") return "\n";
    if (node.type === "ref") {
      const { kind, id, label } = (node.attrs ?? {}) as Record<string, string>;
      return kind && isMentionKind(kind) ? markOf({ kind, id: id ?? "", label: label ?? "" }) : "";
    }
    return (node.content ?? []).map(inline).join("");
  };
  return (doc.content ?? []).map(inline).join("\n");
}


export function markedToDoc(text: string): EditorDoc {
  const lines: Json[][] = [[]];
  for (const segment of parseMarked(text)) {
    if (segment.type === "mention") {
      lines.at(-1)!.push({ type: "ref", attrs: { ...segment.mention } });
      continue;
    }
    segment.text.split("\n").forEach((piece, index) => {
      if (index > 0) lines.push([]);
      if (piece) lines.at(-1)!.push({ type: "text", text: piece });
    });
  }
  return {
    type: "doc",
    content: lines.map((content) =>
      content.length ? { type: "paragraph", content } : { type: "paragraph" },
    ),
  };
}



export type MentionFields = {
  styleTag: string | null;
  analysisTag: string | null;
  pageTemplate: string | null;
  skills: string[];
  context: ChatContextItem[];
};






export function fieldsOf(
  text: string,
  payload?: (kind: MentionKind, id: string) => ChatContextItem | undefined,
): MentionFields {
  const out: MentionFields = {
    styleTag: null,
    analysisTag: null,
    pageTemplate: null,
    skills: [],
    context: [],
  };
  const seen = new Set<string>();
  for (const m of mentionsIn(text)) {
    const key = `${m.kind}:${m.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (m.kind === "style") out.styleTag = m.id;
    else if (m.kind === "analysis") [out.analysisTag, out.pageTemplate] = [m.id, null];
    else if (m.kind === "template") [out.analysisTag, out.pageTemplate] = [null, m.id];
    else if (m.kind === "skill") out.skills.push(m.id);
    else if (CONTEXT_KINDS.has(m.kind))
      out.context.push({ kind: m.kind, id: m.id, label: m.label });
    else if (m.kind === "element" || m.kind === "office" || m.kind === "snippet") {
      const item = payload?.(m.kind, m.id);
      if (item) out.context.push(item);
    }
  }
  return out;
}





export function dropUnknownTags(
  text: string,
  known: { styles: readonly string[]; analyses: readonly string[] },
): { text: string; dropped: string[] } {
  const dropped: string[] = [];
  const next = text.replace(MARK, (whole, label: string, kind: string, id: string) => {
    const list = kind === "style" ? known.styles : kind === "analysis" ? known.analyses : null;
    if (!list || list.includes(unescape(id))) return whole;
    dropped.push(unescape(label));
    return escapeText(`「${unescape(label)}」`);
  });
  return { text: next, dropped };
}

export const fileIdsIn = (text: string) =>
  mentionsIn(text).flatMap((m) => (m.kind === "file" ? [m.id] : []));


export function rewriteFiles(text: string, ids: ReadonlyMap<string, string>): string {
  return text.replace(MARK, (whole, label: string, kind: string, id: string) => {
    if (kind !== "file") return whole;
    const next = ids.get(unescape(id));
    return next ? markOf({ kind: "file", id: next, label: unescape(label) }) : whole;
  });
}




const SLOT: Partial<Record<MentionKind, string>> = {
  style: "style",
  analysis: "analysis",
  template: "analysis",
};

export const MAX_SKILL_MENTIONS = 3;

export type InsertPlan =
  | { action: "insert" }
  | { action: "replace"; replaced: Mention[] }
  | { action: "skip"; reason: "duplicate" | "too-many-skills" };


export function planInsert(existing: readonly Mention[], incoming: Mention): InsertPlan {
  if (existing.some((m) => m.kind === incoming.kind && m.id === incoming.id))
    return { action: "skip", reason: "duplicate" };
  const slot = SLOT[incoming.kind];
  if (slot) {
    const replaced = existing.filter((m) => SLOT[m.kind] === slot);
    return replaced.length ? { action: "replace", replaced } : { action: "insert" };
  }
  if (
    incoming.kind === "skill" &&
    existing.filter((m) => m.kind === "skill").length >= MAX_SKILL_MENTIONS
  )
    return { action: "skip", reason: "too-many-skills" };
  return { action: "insert" };
}


export const MINE = "mine:";


export function tagMention(tag: {
  kind: "style" | "analysis" | "component";
  id: string;
  name: string;
}): Mention {
  if (tag.kind === "analysis" && tag.id.startsWith(MINE))
    return { kind: "template", id: tag.id.slice(MINE.length), label: tag.name };
  return { kind: tag.kind, id: tag.id, label: tag.name };
}
