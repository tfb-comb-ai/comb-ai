import type { ArtifactVersionOut } from "@/lib/assistant.gen";


export type VersionRow = {
  from: number;
  to: number;
  source: string;
  note: string;

  request: string | null;

  messageId: string | null;
  createdAt: string;
  marked: boolean;

  name: string | null;
  remark: string;

  actorName: string | null;

  present: string[];
};

const presentOf = (v: ArtifactVersionOut) => (v.present ?? []).map((p) => p.name || p.id);








export function groupVersions(versions: ArtifactVersionOut[]): VersionRow[] {
  const rows: VersionRow[] = [];
  let lastMessage: string | null = null;
  for (const v of [...versions].sort((a, b) => a.version - b.version)) {
    const last = rows[rows.length - 1];
    const message = v.message_id ?? null;
    if (last && message !== null && message === lastMessage && !last.name && !v.name) {
      last.to = v.version;
      last.note = v.note ?? "";
      last.createdAt = v.created_at;
      last.request ??= v.request ?? null;
      last.marked ||= v.marked ?? false;
      for (const name of presentOf(v)) if (!last.present.includes(name)) last.present.push(name);
    } else {
      rows.push({
        from: v.version,
        to: v.version,
        source: v.source ?? "assistant",
        note: v.note ?? "",
        request: v.request ?? null,
        messageId: message,
        createdAt: v.created_at,
        marked: v.marked ?? false,
        name: v.name ?? null,
        remark: v.remark ?? "",
        actorName: v.actor_name ?? null,
        present: presentOf(v),
      });
    }
    lastMessage = message;
  }
  const newest = rows.reverse();
  return [...newest.filter((row) => row.name), ...newest.filter((row) => !row.name)];
}

export type CardChanges = {

  changed: string[];
  added: string[];
  removed: string[];

  other: boolean;
};

type Cards = { cards: Map<string, { title: string; html: string }>; rest: string };


const squash = (html: string) =>
  html.replace(/>\s+/g, ">").replace(/\s+</g, "<").replace(/\s+/g, " ").trim();

function split(source: string): Cards {
  const doc = new DOMParser().parseFromString(source, "text/html");
  const cards = new Map<string, { title: string; html: string }>();

  for (const el of doc.querySelectorAll("[data-card]")) {
    if (el.parentElement?.closest("[data-card]")) continue;
    const id = el.getAttribute("data-card") ?? "";
    if (cards.has(id)) continue;
    cards.set(id, { title: el.getAttribute("data-card-title") || id, html: squash(el.outerHTML) });
  }
  for (const el of [...doc.querySelectorAll("[data-card]")]) el.remove();
  return { cards, rest: squash(doc.documentElement.outerHTML) };
}






export function cardChanges(before: string, after: string): CardChanges {
  const none: CardChanges = { changed: [], added: [], removed: [], other: false };
  if (typeof DOMParser === "undefined") return none;
  const a = split(before);
  const b = split(after);
  const result: CardChanges = { ...none, other: a.rest !== b.rest };
  for (const [id, card] of b.cards) {
    const old = a.cards.get(id);
    if (!old) result.added.push(card.title);
    else if (old.html !== card.html) result.changed.push(card.title);
  }
  for (const [id, card] of a.cards) if (!b.cards.has(id)) result.removed.push(card.title);
  return result;
}
