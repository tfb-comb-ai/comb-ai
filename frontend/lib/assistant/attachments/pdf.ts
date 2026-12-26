


import type * as Pdfjs from "pdfjs-dist";
import { THUMB_MAX_CHARS, THUMB_SIDE } from "./image";
import { attr, MAX_TEXT_CHARS } from "./text";

type PdfLib = typeof Pdfjs;






export const PDF_ASSETS = {
  cMapUrl: "/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/pdfjs/standard_fonts/",
};

export function formatPdf(name: string, pages: string[]): string {
  const out = [`<pdf filename="${attr(name)}">`];
  pages.forEach((text, i) => out.push(`<page number="${i + 1}">`, text, "</page>"));
  out.push("</pdf>");
  return out.join("\n");
}





export async function readPdfPages(
  lib: PdfLib,
  data: Uint8Array,
  opts: { max?: number; assets?: Partial<typeof PDF_ASSETS> } = {},
) {
  const max = opts.max ?? MAX_TEXT_CHARS;
  const task = lib.getDocument({ data, ...(opts.assets ?? PDF_ASSETS) });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    let firstPage: Pdfjs.PDFPageProxy | undefined;
    let total = 0;
    let early = false;
    for (let i = 1; i <= doc.numPages; i++) {
      if (total > max) {
        early = true;
        break;
      }
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => ("str" in it ? it.str : ""))
        .filter((s) => s.trim())
        .join(" ");
      pages.push(text);
      total += text.length + 1;
      if (i === 1) firstPage = page;
      else page.cleanup();
    }
    return { pages, early, firstPage, destroy: () => task.destroy() };
  } catch (e) {
    await task.destroy();
    throw e;
  }
}

let libPromise: Promise<PdfLib> | undefined;

export function loadPdfjs(): Promise<PdfLib> {
  libPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs")
    .then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      return lib;
    })
    .catch((e) => {
      libPromise = undefined;
      throw e;
    });
  return libPromise;
}


async function firstPageThumbnail(page: Pdfjs.PDFPageProxy): Promise<string | undefined> {
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: Math.min(THUMB_SIDE / base.width, THUMB_SIDE / base.height),
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const png = canvas.toDataURL("image/png");
    return png.length <= THUMB_MAX_CHARS ? png : canvas.toDataURL("image/jpeg", 0.7);
  } catch {
    return undefined;
  } finally {
    page.cleanup();
  }
}

export async function parsePdf(
  bytes: Uint8Array,
  name: string,
  max = MAX_TEXT_CHARS,
): Promise<{ text: string; early: boolean; thumbnail?: string }> {
  const lib = await loadPdfjs();

  const { pages, early, firstPage, destroy } = await readPdfPages(lib, bytes.slice(), { max });
  try {
    return {
      text: formatPdf(name, pages),
      early,
      thumbnail: firstPage && (await firstPageThumbnail(firstPage)),
    };
  } finally {
    await destroy();
  }
}
