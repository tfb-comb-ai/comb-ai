import { useEffect, useSyncExternalStore } from "react";

import type { ChatContextItem } from "@/lib/assistant.gen";





export const MAX_CONTEXT_ITEMS = 8;


const MAX_QUERY_CHARS = 20_000;
const MAX_QUERIES_CHARS = 60_000;
const MAX_TILES = 12;
const size = (value: unknown) => JSON.stringify(value).length;





const clip = (item: ChatContextItem): ChatContextItem => {
  const out: ChatContextItem = {
    kind: item.kind.slice(0, 32),
    id: item.id.slice(0, 200),
    label: item.label.slice(0, 200),
  };
  if (item.report) out.report = item.report.slice(0, 200);
  if (item.element) {



    const { artifact_id, version, card, path, tag, text } = item.element;
    const { selector, component, role, name, styles, source, attachment } = item.element;
    out.element = {
      artifact_id,
      version,
      ...(card ? { card: card.slice(0, 64) } : {}),
      path: path.slice(0, 300),
      tag: tag.slice(0, 20),
      text: text.slice(0, 200),
      ...(selector ? { selector: selector.slice(0, 700) } : {}),
      ...(component ? { component: component.slice(0, 48) } : {}),
      ...(role ? { role: role.slice(0, 32) } : {}),
      ...(name ? { name: name.slice(0, 200) } : {}),
      ...(styles
        ? {
            styles: Object.fromEntries(
              Object.entries(styles)
                .slice(0, 16)
                .map(([key, value]) => [key.slice(0, 32), String(value).slice(0, 120)]),
            ),
          }
        : {}),
      ...(source ? { source: { start: source.start, end: source.end } } : {}),
      ...(attachment ? { attachment: true } : {}),
    };
  }
  if (item.office) {


    const { artifact_id, version, format, sheet, range, paragraph, paragraph_end } = item.office;
    const { slide, page, elements, text } = item.office;
    out.office = {
      artifact_id,
      version,
      format,
      ...(sheet != null ? { sheet: sheet.slice(0, 31) } : {}),
      ...(range != null ? { range: range.slice(0, 40) } : {}),
      ...(paragraph != null ? { paragraph } : {}),
      ...(paragraph_end != null ? { paragraph_end } : {}),
      ...(slide != null ? { slide: slide.slice(0, 80) } : {}),
      ...(page != null ? { page } : {}),
      ...(elements?.length ? { elements: elements.slice(0, 20).map((e) => e.slice(0, 120)) } : {}),
      ...(text ? { text: text.slice(0, 200) } : {}),
    };
  }
  if (item.query && size(item.query) <= MAX_QUERY_CHARS) out.query = item.query;
  if (item.queries?.length && item.queries.length <= MAX_TILES) {
    const tiles = item.queries.map((q) => ({ label: q.label.slice(0, 200), query: q.query }));
    const total = tiles.reduce((sum, tile) => sum + size(tile.query), 0);
    if (total <= MAX_QUERIES_CHARS && tiles.every((tile) => size(tile.query) <= MAX_QUERY_CHARS))
      out.queries = tiles;
  }
  return out;
};
const keyOf = (item: ChatContextItem) => `${item.kind}\u0000${item.id}`;

const signature = (item: ChatContextItem) => JSON.stringify(item);

export function createContextRegistry() {





  type Entry = { token: number; item: ChatContextItem; pinned?: boolean; once?: boolean };
  let entries: Entry[] = [];
  let next = 0;
  let snapshot: ChatContextItem[] = [];

  const dismissed = new Set<string>();
  const listeners = new Set<() => void>();

  const same = (a: ChatContextItem[], b: ChatContextItem[]) =>
    a.length === b.length && a.every((item, i) => signature(item) === signature(b[i]!));
  const recompute = () => {

    const byKey = new Map<string, Entry>();
    for (const entry of entries) {
      byKey.delete(keyOf(entry.item));
      byKey.set(keyOf(entry.item), entry);
    }
    const list = [...byKey.values()].filter((entry) => !dismissed.has(keyOf(entry.item)));
    while (list.length > MAX_CONTEXT_ITEMS) {


      const pins = list.flatMap((entry, index) => (entry.pinned ? [index] : []));
      const registered = list.findIndex((entry) => !entry.pinned);
      list.splice(pins.length > 1 ? pins[0]! : registered >= 0 ? registered : 0, 1);
    }
    const capped = list.map((entry) => entry.item);
    if (same(capped, snapshot)) return;
    snapshot = capped;
    listeners.forEach((fn) => fn());
  };

  return {
    items: () => snapshot,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    register(item: ChatContextItem): () => void {
      const token = next++;
      const clipped = clip(item);
      entries = [...entries, { token, item: clipped }];
      recompute();
      return () => {
        entries = entries.filter((entry) => entry.token !== token);
        if (!entries.some((entry) => keyOf(entry.item) === keyOf(clipped)))
          dismissed.delete(keyOf(clipped));
        recompute();
      };
    },
    dismiss(item: ChatContextItem) {
      const key = keyOf(clip(item));
      const known = entries.length;

      entries = entries.filter((entry) => !(entry.pinned && keyOf(entry.item) === key));
      if (entries.some((entry) => keyOf(entry.item) === key)) dismissed.add(key);
      else if (entries.length === known) return;
      recompute();
    },




    pin(item: ChatContextItem, options: { once?: boolean } = {}) {
      const clipped = clip(item);
      entries = [
        ...entries.filter((entry) => !(entry.pinned && keyOf(entry.item) === keyOf(clipped))),
        { token: next++, item: clipped, pinned: true, once: options.once },
      ];
      dismissed.delete(keyOf(clipped));
      recompute();
    },
    unpin(id: string, kind: string) {
      const key = `${kind.slice(0, 32)}\u0000${id.slice(0, 200)}`;
      const known = entries.length;
      entries = entries.filter((entry) => !(entry.pinned && keyOf(entry.item) === key));
      if (entries.length !== known) recompute();
    },
    releaseOnce() {
      const known = entries.length;
      entries = entries.filter((entry) => !entry.once);
      if (entries.length !== known) recompute();
    },
  };
}

const registry = createContextRegistry();


export const getContextItems = registry.items;
export const dismissContext = registry.dismiss;

export const pinContext = registry.pin;
export const unpinContext = registry.unpin;
export const releaseOnceContext = registry.releaseOnce;

export function useContextItems(): ChatContextItem[] {
  return useSyncExternalStore(registry.subscribe, registry.items, registry.items);
}


export function useAssistantContext(item: ChatContextItem | null) {

  const content = item ? JSON.stringify(item) : null;
  useEffect(() => {
    if (content === null) return;
    return registry.register(JSON.parse(content) as ChatContextItem);
  }, [content]);
}
