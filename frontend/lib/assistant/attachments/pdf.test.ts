import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { formatPdf, PDF_ASSETS, readPdfPages } from "./pdf";

describe("formatPdf", () => {
  it("每页一个 <page number>，外面包 <pdf filename>", () => {
    expect(formatPdf("a.pdf", ["one", "two"])).toBe(
      [
        '<pdf filename="a.pdf">',
        '<page number="1">',
        "one",
        "</page>",
        '<page number="2">',
        "two",
        "</page>",
        "</pdf>",
      ].join("\n"),
    );
  });
});




const pdfjsDir = new URL("../../../node_modules/pdfjs-dist/", import.meta.url).pathname;

const nodeAssets = {
  cMapUrl: `${pdfjsDir}cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${pdfjsDir}standard_fonts/`,
};
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url)));

async function loadLib() {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  lib.GlobalWorkerOptions.workerSrc = pathToFileURL(`${pdfjsDir}legacy/build/pdf.worker.mjs`).href;
  return lib;
}

describe("readPdfPages", () => {
  it("用真 pdfjs 按页取文字（两页的小样例）", async () => {
    const { pages, early, firstPage, destroy } = await readPdfPages(
      await loadLib(),
      fixture("two-pages.pdf"),
      {
        assets: nodeAssets,
      },
    );
    try {
      expect(pages).toEqual(["Hello Page One", "Second Page Text"]);
      expect(early).toBe(false);
      expect(firstPage).toBeDefined();
    } finally {
      await destroy();
    }

  }, 60_000);

  it("累计文字超过上限就不再读后面的页（early）", async () => {
    const { pages, early, destroy } = await readPdfPages(
      await loadLib(),
      fixture("two-pages.pdf"),
      {
        max: 5,
        assets: nodeAssets,
      },
    );
    try {
      expect(pages).toEqual(["Hello Page One"]);
      expect(early).toBe(true);
    } finally {
      await destroy();
    }
  });

  it("上千页的文档：读够就停，读过的页（首页除外）都 cleanup", async () => {
    const cleanups: number[] = [];
    const getPage = vi.fn(async (n: number) => ({
      getTextContent: async () => ({ items: [{ str: `page ${n} ` + "x".repeat(100) }] }),
      cleanup: () => cleanups.push(n),
    }));
    const lib = {
      getDocument: () => ({
        promise: Promise.resolve({ numPages: 5000, getPage }),
        destroy: async () => {},
      }),
    } as unknown as Parameters<typeof readPdfPages>[0];
    const r = await readPdfPages(lib, new Uint8Array(), { max: 300 });
    expect(r.early).toBe(true);
    expect(r.pages.length).toBe(3);
    expect(getPage).toHaveBeenCalledTimes(3);
    expect(cleanups).toEqual([2, 3]);
  });
});


describe("中文 PDF（预定义 CMap）", () => {
  it("给了 cmaps 就读得出文字；不给就是空（所以产品里必须带 PDF_ASSETS）", async () => {
    const lib = await loadLib();
    const withMaps = await readPdfPages(lib, fixture("cjk-cmap.pdf"), { assets: nodeAssets });
    const without = await readPdfPages(lib, fixture("cjk-cmap.pdf"), { assets: {} });
    try {
      expect(withMaps.pages).toEqual(["上海金额"]);
      expect(without.pages).toEqual([""]);
    } finally {
      await withMaps.destroy();
      await without.destroy();
    }
  });

  it("产品用的资源地址是同源的 /pdfjs/…，不走 CDN", () => {
    expect(PDF_ASSETS).toEqual({
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
    });
  });
});
