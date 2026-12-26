


import { strFromU8, unzipSync } from "fflate";
import { attr, LineSink, MAX_TEXT_CHARS } from "./text";


export const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;

const MAX_DOM_BYTES = 50 * 1024 * 1024;


export function unzipParts(bytes: Uint8Array, want: (name: string) => boolean) {

  let total = 0;
  unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize;
      return false;
    },
  });
  if (total > MAX_UNZIPPED_BYTES) throw new Error("zip too large when inflated");
  return unzipSync(bytes, { filter: (f) => want(f.name) });
}

export function parseXmlText(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("invalid xml");
  return doc;
}

export function parseXml(bytes: Uint8Array): Document {
  return parseXmlText(strFromU8(bytes));
}


export function children(el: Element, name: string): Element[] {
  return Array.from(el.children).filter((c) => c.localName === name);
}


export function descendants(el: Document | Element, name: string): Element[] {
  return Array.from(el.getElementsByTagNameNS("*", name));
}

export interface Extracted {
  text: string;

  early: boolean;
}



function paragraphText(p: Element): string {
  let s = "";
  const walk = (el: Element) => {
    for (const c of Array.from(el.children)) {
      switch (c.localName) {
        case "t":
          s += c.textContent ?? "";
          break;
        case "tab":
          s += "\t";
          break;
        case "br":
        case "cr":
          s += "\n";
          break;
        case "Fallback":
          break;
        default:
          walk(c);
      }
    }
  };
  walk(p);
  return s;
}


function emitTable(tbl: Element, sink: LineSink): boolean {
  sink.add("[Table]");
  for (const tr of children(tbl, "tr")) {
    if (sink.full) return true;
    sink.add(
      children(tr, "tc")
        .map((tc) =>
          descendants(tc, "p")
            .map(paragraphText)
            .filter((t) => t.trim())
            .join(" "),
        )
        .join(" | "),
    );
  }
  sink.add("[/Table]");
  return false;
}


function collectBlocks(parent: Element, sink: LineSink): boolean {
  for (const c of Array.from(parent.children)) {
    if (sink.full) return true;
    if (c.localName === "p") {
      const t = paragraphText(c);
      if (t.trim()) sink.add(t);
    } else if (c.localName === "tbl") {
      if (emitTable(c, sink)) return true;
    } else if (c.localName === "sdt") {
      for (const content of children(c, "sdtContent"))
        if (collectBlocks(content, sink)) return true;
    }
  }
  return false;
}


export function parseDocx(bytes: Uint8Array, name: string, max = MAX_TEXT_CHARS): Extracted {
  const xml = unzipParts(bytes, (n) => n === "word/document.xml")["word/document.xml"];
  if (!xml || xml.length > MAX_DOM_BYTES) throw new Error("not a readable docx");
  const body = descendants(parseXml(xml), "body")[0];
  if (!body) throw new Error("not a docx");
  const sink = new LineSink(max);
  const early = collectBlocks(body, sink);
  return {
    text: [
      `<docx filename="${attr(name)}">`,
      '<page number="1">',
      ...sink.lines,
      "</page>",
      "</docx>",
    ].join("\n"),
    early,
  };
}



const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const SKIP_PLACEHOLDERS = new Set(["sldNum", "sldImg"]);


function slideParagraphs(xml: Uint8Array): string[] {
  const out: string[] = [];
  for (const p of descendants(parseXml(xml), "p")) {
    if (p.namespaceURI !== A_NS) continue;
    let shape: Element | null = p.parentElement;
    while (shape && shape.localName !== "sp") shape = shape.parentElement;
    const ph = shape ? descendants(shape, "ph")[0] : undefined;
    if (ph && SKIP_PLACEHOLDERS.has(ph.getAttribute("type") ?? "")) continue;
    let s = "";
    for (const el of Array.from(p.getElementsByTagNameNS(A_NS, "*"))) {
      if (el.localName === "t") s += el.textContent ?? "";
      else if (el.localName === "br") s += "\n";
    }
    if (s.trim()) out.push(s);
  }
  return out;
}

function numbered(parts: Record<string, Uint8Array>, re: RegExp): [number, Uint8Array][] {
  return Object.entries(parts)
    .flatMap(([n, data]) => {
      const m = re.exec(n);
      return m ? [[Number(m[1]), data] as [number, Uint8Array]] : [];
    })
    .sort((a, b) => a[0] - b[0]);
}






export function parsePptx(bytes: Uint8Array, name: string, max = MAX_TEXT_CHARS): Extracted {
  const parts = unzipParts(bytes, (n) =>
    /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(n),
  );
  const slides = numbered(parts, /^ppt\/slides\/slide(\d+)\.xml$/);
  if (!slides.length) throw new Error("not a pptx");
  const sink = new LineSink(max);
  let early = false;
  for (const [n, xml] of slides) {
    if (sink.full) {
      early = true;
      break;
    }
    sink.add(`<slide number="${n}">`, slideParagraphs(xml).join("\n"), "</slide>");
  }
  let hasNotes = false;
  if (!early) {
    for (const [n, xml] of numbered(parts, /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/)) {
      if (sink.full) {
        early = true;
        break;
      }
      const t = slideParagraphs(xml).join(" ");
      if (!t.trim()) continue;
      if (!hasNotes) sink.add("<notes>");
      hasNotes = true;
      sink.add(`[Slide ${n} notes]: ${t}`);
    }
  }
  return {
    text: [
      `<pptx filename="${attr(name)}">`,
      ...sink.lines,
      ...(hasNotes ? ["</notes>"] : []),
      "</pptx>",
    ].join("\n"),
    early,
  };
}
