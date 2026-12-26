






import type { PickedElement } from "@/lib/data-app";
import { elementLabel } from "@/lib/assistant/picked";


export const MAX_NOTES = 20;

export const NOTE_CONTEXT_LIMIT = 8;

export const NOTE_TEXT_MAX = 500;

export type PageNote = { id: number; element: PickedElement; text: string };


export function addNotes(
  notes: PageNote[],
  elements: PickedElement[],
  nextId: () => number,
): { notes: PageNote[]; added: number } {
  let out = notes;
  let added = 0;
  for (const element of elements) {
    const key = element.selector ?? element.path;
    if (out.some((note) => (note.element.selector ?? note.element.path) === key)) continue;
    if (out.length >= MAX_NOTES) break;
    out = [...out, { id: nextId(), element, text: "" }];
    added += 1;
  }
  return { notes: out, added };
}

export const updateNote = (notes: PageNote[], id: number, text: string): PageNote[] =>
  notes.map((note) => (note.id === id ? { ...note, text: text.slice(0, NOTE_TEXT_MAX) } : note));

export const removeNote = (notes: PageNote[], id: number): PageNote[] =>
  notes.filter((note) => note.id !== id);


export const badgesOf = (notes: PageNote[]) =>
  notes.map((note, index) => ({
    n: index + 1,
    ...(note.element.src ? { src: note.element.src } : {}),
    selector: note.element.selector ?? note.element.path,
  }));


export const notesReady = (notes: { text: string }[]): boolean =>
  notes.length > 0 && notes.every((note) => note.text.trim().length > 0);

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();





export function notesMessage(notes: PageNote[], header: string): string {
  const lines = notes.map((note, index) => {
    const el = note.element;
    const where = oneLine(el.selector ?? el.path).slice(0, 200);
    const text = el.text ? `「${oneLine(el.text).slice(0, 60)}」` : "";
    return `${index + 1}. 〈${elementLabel(el)}〉${text}（${where}）：${oneLine(note.text)}`;
  });
  return [header, ...lines].join("\n");
}
