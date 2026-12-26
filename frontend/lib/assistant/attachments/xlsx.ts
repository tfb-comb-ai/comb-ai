




import { children, descendants, Extracted, parseXml, parseXmlText, unzipParts } from "./office";
import { attr, extOf, LineSink, MAX_TEXT_CHARS, mediaTypeOfExt } from "./text";

export interface ExtractedImage {
  name: string;
  mediaType: string;
  data: Blob;
}


export const MAX_COLS = 512;
const CHUNK_BYTES = 1 << 20;







function* scanElements(
  bytes: Uint8Array,
  name: string,
): Generator<{ raw: string; el: () => Element }> {
  const decoder = new TextDecoder();
  const re = new RegExp(
    `<(?:[\\w.-]+:)?${name}(?=[\\s/>])[^>]*?(?:/>|>[\\s\\S]*?</(?:[\\w.-]+:)?${name}>)`,
    "g",
  );
  let buf = "";
  let root: { open: string; close: string } | undefined;
  for (let pos = 0; pos < bytes.length; pos += CHUNK_BYTES) {
    buf += decoder.decode(bytes.subarray(pos, pos + CHUNK_BYTES), { stream: true });
    if (!root) {
      const m = /<(?![?!])([\w.:-]+)[^>]*>/.exec(buf);
      if (!m) continue;
      if (m[0].endsWith("/>")) return;
      root = { open: m[0], close: `</${m[1]}>` };
    }
    re.lastIndex = 0;
    let end = 0;
    for (let m; (m = re.exec(buf));) {
      end = re.lastIndex;
      const raw = m[0];
      const { open, close } = root;
      yield { raw, el: () => descendants(parseXmlText(open + raw + close), name)[0] };
    }
    buf = buf.slice(end);
  }
}


function colIndex(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Za-z]+/.exec(ref)?.[0] ?? "")
    n = n * 26 + (ch.toUpperCase().charCodeAt(0) - 64);
  return n;
}


function richText(el: Element): string {
  let s = "";
  for (const c of Array.from(el.children)) {
    if (c.localName === "t") s += c.textContent ?? "";
    else if (c.localName === "r") for (const t of children(c, "t")) s += t.textContent ?? "";
  }
  return s;
}


function sharedStrings(bytes: Uint8Array | undefined): (i: number) => string {
  const it = bytes ? scanElements(bytes, "si") : undefined;
  const cache: string[] = [];
  return (i) => {
    while (it && cache.length <= i) {
      const next = it.next();
      if (next.done) break;
      cache.push(richText(next.value.el()));
    }
    return cache[i] ?? "";
  };
}





function cellValue(c: Element, shared: (i: number) => string): string {
  const t = c.getAttribute("t");
  if (t === "inlineStr") return children(c, "is").map(richText).join("");
  const v = children(c, "v")[0]?.textContent ?? "";
  if (t === "s") return shared(Number(v));
  if (t === "b") return v === "" ? "" : v === "1" ? "TRUE" : "FALSE";
  return v;
}

const field = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const HAS_VALUE = /<(?:[\w.-]+:)?(?:v|is)[\s>]/;






function sheetRows(xml: Uint8Array, shared: (i: number) => string, sink: LineSink): boolean {
  let nextLine = 1;
  let autoRow = 0;
  let droppedCols = false;
  let early = false;
  for (const { raw, el } of scanElements(xml, "row")) {
    if (sink.full) {
      early = true;
      break;
    }
    const r = Number(/^<[^>]*?\sr="(\d+)"/.exec(raw)?.[1]) || autoRow + 1;
    autoRow = r;
    if (!HAS_VALUE.test(raw)) continue;
    while (nextLine < r && !sink.full) {
      sink.add("");
      nextLine++;
    }
    if (sink.full) {
      early = true;
      break;
    }
    const fields: string[] = [];
    let autoCol = 0;
    for (const c of children(el(), "c")) {
      const ref = c.getAttribute("r");
      const col = (ref && colIndex(ref)) || autoCol + 1;
      autoCol = col;
      if (col > MAX_COLS) {
        droppedCols = true;
        continue;
      }
      const v = cellValue(c, shared);
      if (v === "") continue;
      while (fields.length < col - 1) fields.push("");
      fields[col - 1] = field(v);
    }
    sink.add(fields.join(","));
    nextLine = Math.max(nextLine, r + 1);
  }
  if (droppedCols) sink.add(`[第 ${MAX_COLS} 列之后的单元格已省略]`);
  return early;
}

export function parseXlsx(
  bytes: Uint8Array,
  name: string,
  max = MAX_TEXT_CHARS,
): Extracted & { images: ExtractedImage[] } {
  const parts = unzipParts(
    bytes,
    (n) =>
      n === "xl/workbook.xml" ||
      n === "xl/_rels/workbook.xml.rels" ||
      n === "xl/sharedStrings.xml" ||
      n.startsWith("xl/worksheets/") ||
      n.startsWith("xl/media/"),
  );
  if (!parts["xl/workbook.xml"]) throw new Error("not an xlsx");

  const targets = new Map<string, string>();
  if (parts["xl/_rels/workbook.xml.rels"]) {
    for (const rel of descendants(parseXml(parts["xl/_rels/workbook.xml.rels"]), "Relationship")) {

      const path = new URL(
        rel.getAttribute("Target") ?? "",
        "file:///xl/workbook.xml",
      ).pathname.slice(1);
      targets.set(rel.getAttribute("Id") ?? "", path);
    }
  }
  const shared = sharedStrings(parts["xl/sharedStrings.xml"]);

  const sink = new LineSink(max);
  let early = false;
  sink.add(`<excel filename="${attr(name)}">`);
  for (const [i, sheet] of descendants(parseXml(parts["xl/workbook.xml"]), "sheet").entries()) {
    if (sink.full) {
      early = true;
      break;
    }

    const rid = Array.from(sheet.attributes).find((a) => a.localName === "id")?.value ?? "";
    const data = parts[targets.get(rid) ?? ""];
    sink.add(`<sheet name="${attr(sheet.getAttribute("name") ?? "")}" index="${i + 1}">`);
    if (data) early = sheetRows(data, shared, sink);
    sink.add("</sheet>");
    if (early) break;
  }
  sink.add("</excel>");


  const images = Object.entries(parts).flatMap(([n, data]) => {
    if (!n.startsWith("xl/media/") || n.endsWith("/")) return [];
    const fileName = n.slice("xl/media/".length);
    const mediaType = mediaTypeOfExt(extOf(fileName));
    if (!mediaType?.startsWith("image/")) return [];
    return [{ name: fileName, mediaType, data: new Blob([data as BlobPart], { type: mediaType }) }];
  });
  return { text: sink.text, images, early };
}
