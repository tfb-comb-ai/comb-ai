import type { ChatContextItem } from "@/lib/assistant.gen";
import type { PickedElement } from "@/lib/data-app";
import { tagAt } from "@/lib/assistant/page-source";

type Rect = PickedElement["rect"];





export const elementLabel = (picked: PickedElement): string => {
  if (!picked.title) return picked.tag;
  const isCard = picked.path.startsWith("[data-card=") && !picked.path.includes(" > ");
  return isCard ? picked.title : `${picked.title} / ${picked.tag}`;
};








export function elementItem(
  artifact: { id: string; version: number; html?: string },
  picked: PickedElement,
): ChatContextItem {
  const tag = picked.src && artifact.html ? tagAt(artifact.html, picked.src) : null;
  return {
    kind: "element",
    id: `${artifact.id}#${picked.path}`.slice(0, 200),
    label: elementLabel(picked).slice(0, 200),
    element: {
      artifact_id: artifact.id,
      version: artifact.version,
      ...(picked.card ? { card: picked.card } : {}),
      path: picked.path,
      tag: picked.tag,
      text: picked.text,
      ...(picked.selector && picked.selector !== picked.path ? { selector: picked.selector } : {}),
      ...(picked.component ? { component: picked.component } : {}),
      ...(picked.role ? { role: picked.role } : {}),
      ...(picked.name ? { name: picked.name } : {}),
      ...(picked.styles ? { styles: picked.styles } : {}),
      ...(tag ? { source: { start: tag.start, end: tag.outerEnd } } : {}),
    },
  } as ChatContextItem;
}


export function anchorOf(items: PickedElement[]): Rect {
  const left = Math.min(...items.map((item) => item.rect.x));
  const top = Math.min(...items.map((item) => item.rect.y));
  const right = Math.max(...items.map((item) => item.rect.x + item.rect.width));
  const bottom = Math.max(...items.map((item) => item.rect.y + item.rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

const GAP = 8;





export function popoverPosition(
  anchor: Rect,
  bounds: { width: number; height: number },
  size: { width: number; height: number },
): { left: number; top: number } {
  const below = anchor.y + anchor.height + GAP;
  const above = anchor.y - GAP - size.height;
  const top =
    below + size.height <= bounds.height
      ? below
      : above >= 0
        ? above
        : bounds.height - size.height - GAP;
  const left = Math.min(anchor.x, bounds.width - size.width - GAP);
  return { left: Math.max(0, left), top: Math.max(0, top) };
}
