






import type { DocDocument } from "@/lib/office/vendor/what-iff/docx/univer-doc-types";
import type { ChatContextItem } from "@/lib/assistant.gen";

import { ait } from "./text";

export type OfficeSelection =
  | { format: "xlsx"; sheet: string; range: string; text: string }
  | { format: "docx"; paragraph: number; paragraphEnd: number; text: string }
  | { format: "pptx"; slide: string; page: number; elements: string[]; text: string }

  | { format: "md"; line: number; lineEnd: number; text: string };

const TEXT = 200;
const squash = (text: string) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > TEXT ? `${one.slice(0, TEXT - 1)}…` : one;
};

export function selectionLabel(sel: OfficeSelection): string {
  if (sel.format === "xlsx") return `${sel.sheet}!${sel.range}`;
  if (sel.format === "docx")
    return sel.paragraph === sel.paragraphEnd
      ? ait.paragraphLabel(sel.paragraph)
      : ait.paragraphsLabel(sel.paragraph, sel.paragraphEnd);
  if (sel.format === "md")
    return sel.line === sel.lineEnd
      ? ait.lineLabel(sel.line)
      : ait.linesLabel(sel.line, sel.lineEnd);
  return sel.elements.length
    ? ait.slideElementsLabel(sel.page, sel.elements.length)
    : ait.slideLabel(sel.page);
}


export function selectionItem(
  artifact: { id: string; version: number; title: string },
  sel: OfficeSelection,
): ChatContextItem {
  const where =
    sel.format === "xlsx"
      ? `${sel.sheet}!${sel.range}`
      : sel.format === "docx"
        ? `p${sel.paragraph}-${sel.paragraphEnd}`
        : sel.format === "md"
          ? `p${sel.line}-${sel.lineEnd}`
          : `${sel.slide}:${sel.elements.join(",")}`;
  const office =
    sel.format === "xlsx"
      ? { sheet: sel.sheet.slice(0, 31), range: sel.range.slice(0, 40) }
      : sel.format === "docx"
        ? { paragraph: sel.paragraph, paragraph_end: sel.paragraphEnd }
        : sel.format === "md"
          ? { paragraph: sel.line, paragraph_end: sel.lineEnd }
          : { slide: sel.slide, page: sel.page, elements: sel.elements.slice(0, 20) };
  return {
    kind: "office",
    id: `${artifact.id}@${artifact.version}#${where}`.slice(0, 200),
    label: `${artifact.title} · ${selectionLabel(sel)}`.slice(0, 200),
    office: {
      artifact_id: artifact.id,
      version: artifact.version,
      format: sel.format,
      text: squash(sel.text),
      ...office,
    },
  } as ChatContextItem;
}



export function paragraphAt(doc: DocDocument, offset: number): number {
  const paragraphs = doc.body?.paragraphs ?? [];
  const at = paragraphs.findIndex((p) => p.startIndex >= offset);
  return (at < 0 ? paragraphs.length - 1 : at) + 1;
}


export function paragraphsText(doc: DocDocument, a: number, b: number): string {
  const paragraphs = doc.body?.paragraphs ?? [];
  const stream = doc.body?.dataStream ?? "";
  const start = a > 1 ? (paragraphs[a - 2]?.startIndex ?? -1) + 1 : 0;
  const end = paragraphs[b - 1]?.startIndex ?? stream.length;
  return stream.slice(start, end).replace(/[\x00-\x08\x0b-\x1f]/g, " ");
}
