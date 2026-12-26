






import JSZip from "jszip";

import type { Deck, Slide, SlideElement } from "../vendor/what-iff/pptx/deck-model";
import { blankDeck } from "../vendor/what-iff/pptx/deck-model";
import { deckToPptx } from "../vendor/what-iff/pptx/pptx-export";
import { pptxToDeck } from "../vendor/what-iff/pptx/pptx-import";
import { sameModel } from "../vendor/what-iff/pptx/pptx-patch";
import type { FidelityReport } from "../vendor/what-iff/shared/fidelity";

export type { Deck, Slide, SlideElement } from "../vendor/what-iff/pptx/deck-model";

export interface PptxImport {
  deck: Deck;
  report: FidelityReport;
}


const partNumber = (path: string | undefined) => /(\d+)\.xml$/.exec(path ?? "")?.[1];






export function withStableIds(deck: Deck): Deck {
  const seen = new Set<string>();
  const unique = (id: string) => {
    let out = id;
    for (let n = 2; seen.has(out); n++) out = `${id}_${n}`;
    seen.add(out);
    return out;
  };
  const elements = (els: SlideElement[], prefix: string, within: string): SlideElement[] =>
    els.map((el, i) => {
      const id = unique(
        el.sourceId ? `${prefix}-sp${el.sourceId.replace(/#/g, "_")}` : `${within}-${i + 1}`,
      );
      return el.kind === "group"
        ? { ...el, id, children: elements(el.children, id, id) }
        : { ...el, id };
    });
  return {
    ...deck,
    slides: deck.slides.map((slide, index) => {
      const sid = unique(
        partNumber(slide.sourcePath) ? `s${partNumber(slide.sourcePath)}` : `s-new${index + 1}`,
      );
      return {
        ...slide,
        id: sid,
        layoutElements: slide.layoutElements.map((el, i) => ({
          ...el,
          id: `${sid}-layout${i + 1}`,
        })),
        elements: elements(slide.elements, sid, `${sid}-el`),
      } satisfies Slide;
    }),
  };
}

export async function importPptx(bytes: Uint8Array, name: string): Promise<PptxImport> {
  const result = await pptxToDeck(bytes, { id: "deck", name });
  return { deck: withStableIds(result.deck), report: result.report };
}

export interface PptxSaveOutput {
  bytes: Uint8Array;

  savedAs: "original" | "patch";
  report: FidelityReport;

  slides: number;
}


export function changedSlides(imported: Deck, current: Deck): number {
  const before = new Map(imported.slides.map((s) => [s.id, s]));
  let n = 0;
  for (const slide of current.slides) {
    const was = before.get(slide.id);
    if (!was || !sameModel(slide, was)) n++;
    before.delete(slide.id);
  }
  n += before.size;
  const order = current.slides.map((s) => s.id).join();
  if (!n && order !== imported.slides.map((s) => s.id).join()) n = 1;
  return n;
}





export async function savePptx(input: {
  original: Uint8Array;
  imported: Deck;
  current: Deck;

  layouts?: Record<string, string>;
}): Promise<PptxSaveOutput> {
  const slides = changedSlides(input.imported, input.current);
  const relayout = Object.entries(input.layouts ?? {}).filter(([id]) =>
    input.current.slides.some((s) => s.id === id && s.sourcePath),
  );
  if (!slides && !relayout.length)
    return {
      bytes: input.original,
      savedAs: "original",
      report: { dropped: [], warnings: [] },
      slides,
    };
  const out = slides
    ? await deckToPptx(input.current, { original: input.original, imported: input.imported })
    : { bytes: input.original, report: { dropped: [], warnings: [] } };
  const bytes = relayout.length
    ? await setSlideLayouts(
        out.bytes,
        Object.fromEntries(
          relayout.map(([id, layout]) => [
            input.current.slides.find((s) => s.id === id)!.sourcePath!,
            layout,
          ]),
        ),
      )
    : out.bytes;
  return {
    bytes,
    savedAs: "patch",
    report: out.report,
    slides: slides + relayout.filter(([id]) => !changedIds(input).has(id)).length,
  };
}

const changedIds = (input: { imported: Deck; current: Deck }) => {
  const before = new Map(input.imported.slides.map((s) => [s.id, s]));
  return new Set(
    input.current.slides
      .filter((s) => !before.get(s.id) || !sameModel(s, before.get(s.id)!))
      .map((s) => s.id),
  );
};


export interface SlideLayout {
  path: string;
  name: string;
}

export async function readLayouts(bytes: Uint8Array): Promise<SlideLayout[]> {
  const zip = await JSZip.loadAsync(bytes);
  const out: SlideLayout[] = [];
  for (const path of Object.keys(zip.files)) {
    if (!/^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(path)) continue;
    const xml = (await zip.file(path)!.async("string")).slice(0, 4000);
    const name = /<p:cSld\b[^>]*\bname="([^"]*)"/.exec(xml)?.[1] ?? "";
    out.push({ path, name: name.replace(/&amp;/g, "&").replace(/&quot;/g, '"') || path });
  }
  return out.sort((a, b) => Number(partNumber(a.path)) - Number(partNumber(b.path)));
}


export async function slideLayoutsOf(bytes: Uint8Array): Promise<Record<string, string>> {
  const zip = await JSZip.loadAsync(bytes);
  const out: Record<string, string> = {};
  for (const path of Object.keys(zip.files)) {
    const m = /^ppt\/slides\/_rels\/(slide\d+\.xml)\.rels$/.exec(path);
    if (!m) continue;
    const xml = await zip.file(path)!.async("string");
    const target =
      /<Relationship\b[^>]*slideLayout"[^>]*Target="([^"]+)"|<Relationship\b[^>]*Target="([^"]+)"[^>]*slideLayout"/.exec(
        xml,
      );
    const t = target?.[1] ?? target?.[2];
    if (t)
      out[`ppt/slides/${m[1]}`] = t.startsWith("/")
        ? t.slice(1)
        : `ppt/${t.replace(/^\.\.\//, "")}`;
  }
  return out;
}





export async function setSlideLayouts(
  bytes: Uint8Array,
  changes: Record<string, string>,
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  for (const [slidePath, layoutPath] of Object.entries(changes)) {
    if (!zip.file(layoutPath)) throw new Error(`no such layout: ${layoutPath}`);
    const relsPath = slidePath.replace(/([^/]+)$/, "_rels/$1.rels");
    const xml = await zip.file(relsPath)?.async("string");
    if (!xml) throw new Error(`no relationships for ${slidePath}`);
    const target = `../slideLayouts/${layoutPath.split("/").pop()}`;
    const next = xml.replace(/<Relationship\b[^>]*\/>/g, (tag) =>
      /Type="[^"]*\/slideLayout"/.test(tag)
        ? tag.replace(/Target="[^"]*"/, `Target="${target}"`)
        : tag,
    );
    zip.file(relsPath, next);
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}


export async function blankPptx(title: string): Promise<Uint8Array> {
  const out = await deckToPptx(blankDeck("deck", title), {
    factory: async () => new (await import("pptxgenjs")).default(),
  });
  return out.bytes;
}
