






import { MAX_NOTES, NOTE_TEXT_MAX } from "@/lib/assistant/page-notes";
import type { OfficeShow } from "@/components/office/editor-types";

import { selectionLabel, type OfficeSelection } from "./ai/selection";
import type { SheetSource } from "./ai/sources";

export type OfficeNote = { id: number; sel: OfficeSelection; text: string };


export function addOfficeNote(
  notes: OfficeNote[],
  sel: OfficeSelection,
  nextId: () => number,
): { notes: OfficeNote[]; id: number | null } {
  const key = selectionLabel(sel);
  const had = notes.find((note) => selectionLabel(note.sel) === key);
  if (had) return { notes, id: had.id };
  if (notes.length >= MAX_NOTES) return { notes, id: null };
  const id = nextId();
  return { notes: [...notes, { id, sel, text: "" }], id };
}

export const updateOfficeNote = (notes: OfficeNote[], id: number, text: string): OfficeNote[] =>
  notes.map((note) => (note.id === id ? { ...note, text: text.slice(0, NOTE_TEXT_MAX) } : note));

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();


export function officeNotesMessage(notes: OfficeNote[], header: string): string {
  const lines = notes.map((note, index) => {
    const text = note.sel.text ? `「${oneLine(note.sel.text).slice(0, 60)}」` : "";
    return `${index + 1}. 〈${selectionLabel(note.sel)}〉${text}：${oneLine(note.text)}`;
  });
  return [header, ...lines].join("\n");
}


export function locateTarget(sel: OfficeSelection): OfficeShow | null {
  if (sel.format === "xlsx")
    return {
      action: "select",
      target: { range: `'${sel.sheet.replace(/'/g, "''")}'!${sel.range}` },
    };
  if (sel.format === "docx") return { action: "select", target: { paragraph: sel.paragraph } };
  if (sel.format === "pptx")
    return {
      action: sel.elements.length ? "select" : "scroll_to",
      target: { page: sel.page, ...(sel.elements[0] ? { element: sel.elements[0] } : {}) },
    } as OfficeShow;
  return null;
}



const col = (letters: string) =>
  [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);


export function rangeBox(ref: string): [number, number, number, number] | null {
  const parts = ref.replace(/\$/g, "").split(":");
  const corner = (part: string): [number, number] | null => {
    const m = /^([A-Za-z]{0,3})(\d*)$/.exec(part.trim());
    if (!m || (!m[1] && !m[2])) return null;
    return [m[2] ? Number(m[2]) : 0, m[1] ? col(m[1]) : 0];
  };
  const a = corner(parts[0] ?? "");
  const b = corner(parts[1] ?? parts[0] ?? "");
  if (!a || !b) return null;
  const lo = (x: number, y: number) => Math.min(x || 1, y || 1);
  const hi = (x: number, y: number) => Math.max(x || Infinity, y || Infinity);
  return [lo(a[0], b[0]), lo(a[1], b[1]), hi(a[0], b[0]), hi(a[1], b[1])];
}


export function sourcesAt(sources: SheetSource[], sel: OfficeSelection | null): SheetSource[] {
  if (!sel || sel.format !== "xlsx") return [];
  const box = rangeBox(sel.range);
  if (!box) return [];
  return sources.filter((source) => {
    if (source.sheet !== sel.sheet) return false;
    const other = rangeBox(source.range);
    return (
      !!other &&
      box[0] <= other[2] &&
      other[0] <= box[2] &&
      box[1] <= other[3] &&
      other[1] <= box[3]
    );
  });
}
