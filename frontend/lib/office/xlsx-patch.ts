import JSZip from "jszip";

import { resolveTarget } from "./vendor/what-iff/shared/ooxml";
import {
  pxToExcelWidth,
  pxToPoints,
  type UniverCell,
  type UniverRange,
  type UniverSheet,
  type UniverWorkbook,
} from "./vendor/what-iff/xlsx/univer-sheet-types";
import { styleToExcel, type UniverStyle } from "./vendor/what-iff/xlsx/xlsx-styles";













export interface XlsxPatchResult {
  bytes: Uint8Array;

  cells: number;
  warnings: string[];
}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

const SHEET_SKIP = new Set([
  "cellData",
  "mergeData",
  "rowData",
  "columnData",
  "scrollTop",
  "scrollLeft",
  "rowCount",
  "columnCount",
  "zoomRatio",
]);

function canonical(value: unknown): string {
  if (value === null || value === undefined || typeof value !== "object")
    return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

const sheetShape = (sheet: UniverSheet) =>
  canonical(Object.fromEntries(Object.entries(sheet).filter(([key]) => !SHEET_SKIP.has(key))));

const styleOf = (book: UniverWorkbook, cell: UniverCell | undefined): UniverStyle | null => {
  const s = cell?.s;
  if (!s) return null;
  return typeof s === "string" ? (book.styles[s] ?? null) : (s as UniverStyle);
};

const GROUPS = {
  font: ["ff", "fs", "it", "bl", "ul", "st", "cl", "va"],
  fill: ["bg"],
  border: ["bd"],
  numFmt: ["n"],
  alignment: ["ht", "vt", "tb", "tr", "pd"],
} as const;
type Group = keyof typeof GROUPS;
const pick = (style: UniverStyle | null, keys: readonly string[]) =>
  canonical(
    Object.fromEntries(keys.map((k) => [k, (style as Record<string, unknown> | null)?.[k]])),
  );

const valueKey = (cell: UniverCell | undefined) =>
  canonical({
    v: cell?.v === "" ? null : cell?.v,
    t: cell?.v === undefined || cell?.v === null ? null : cell?.t,
    f: cell?.f,
    p: cell?.p ? { d: cell.p.body.dataStream, r: cell.p.body.textRuns } : null,
  });

export function colName(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    out = String.fromCharCode(65 + m) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const escapeXml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")

    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

const attrOf = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? m[1]! : null;
};

function setAttr(tag: string, name: string, value: string | null): string {
  const re = new RegExp(`\\s${name}="[^"]*"`);
  if (value === null) return tag.replace(re, "");
  if (re.test(tag)) return tag.replace(re, ` ${name}="${value}"`);
  return tag.replace(/^(<[\w:]+)/, `$1 ${name}="${value}"`);
}


class StyleSheet {
  private added: Record<"numFmts" | "fonts" | "fills" | "borders" | "cellXfs", string[]> = {
    numFmts: [],
    fonts: [],
    fills: [],
    borders: [],
    cellXfs: [],
  };
  private counts: Record<string, number> = {};
  private xfs: string[] = [];
  private nextNumFmt = 164;
  private numFmtIds = new Map<string, number>();
  private made = new Map<string, number>();

  constructor(private xml: string) {
    for (const name of ["fonts", "fills", "borders", "cellXfs"] as const)
      this.counts[name] = this.items(name).length;
    this.xfs = this.items("cellXfs");
    for (const m of xml.matchAll(/<numFmt\b[^>]*\/?>/g)) {
      const id = Number(attrOf(m[0], "numFmtId"));
      const code = attrOf(m[0], "formatCode");
      if (code !== null) this.numFmtIds.set(unescape(code), id);
      if (id >= this.nextNumFmt) this.nextNumFmt = id + 1;
    }
  }

  private items(name: string): string[] {
    const block = new RegExp(`<${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${name}>)`).exec(this.xml);
    if (!block?.[1]) return [];
    const child = { fonts: "font", fills: "fill", borders: "border", cellXfs: "xf" }[name]!;
    return [
      ...block[1].matchAll(new RegExp(`<${child}\\b[^>]*?(?:/>|>[\\s\\S]*?</${child}>)`, "g")),
    ].map((m) => m[0]);
  }

  private push(name: keyof StyleSheet["added"], xml: string): number {
    const at = (this.counts[name] ?? 0) + this.added[name].length;
    this.added[name].push(xml);
    return at;
  }

  private numFmtId(pattern: string | undefined): number {
    if (!pattern || pattern === "General") return 0;
    const builtin = BUILTIN_FORMATS[pattern];
    if (builtin !== undefined) return builtin;
    const known = this.numFmtIds.get(pattern);
    if (known !== undefined) return known;
    const id = this.nextNumFmt++;
    this.numFmtIds.set(pattern, id);
    this.added.numFmts.push(`<numFmt numFmtId="${id}" formatCode="${escapeXml(pattern)}"/>`);
    return id;
  }


  xfFor(base: number, style: UniverStyle | null, changed: Group[]): number {
    const key = `${base}|${changed.join(",")}|${canonical(style)}`;
    const hit = this.made.get(key);
    if (hit !== undefined) return hit;
    const excel = styleToExcel(style);
    let xf = this.xfs[base] ?? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
    let open = /^<xf\b[^>]*?\/?>/.exec(xf)![0].replace(/\/>$/, ">");
    let alignment = /<alignment\b[^>]*\/>/.exec(xf)?.[0] ?? "";
    const rest = xf
      .replace(/^<xf\b[^>]*?\/?>/, "")
      .replace(/<\/xf>$/, "")
      .replace(/<alignment\b[^>]*\/>/, "");
    if (changed.includes("font")) {
      open = setAttr(open, "fontId", String(this.push("fonts", fontXml(excel.font))));
      open = setAttr(open, "applyFont", "1");
    }
    if (changed.includes("fill")) {
      open = setAttr(
        open,
        "fillId",
        String(this.push("fills", fillXml(excel.fill as { fgColor?: Color } | undefined))),
      );
      open = setAttr(open, "applyFill", "1");
    }
    if (changed.includes("border")) {
      open = setAttr(open, "borderId", String(this.push("borders", borderXml(excel.border))));
      open = setAttr(open, "applyBorder", "1");
    }
    if (changed.includes("numFmt")) {
      open = setAttr(open, "numFmtId", String(this.numFmtId(excel.numFmt)));
      open = setAttr(open, "applyNumberFormat", "1");
    }
    if (changed.includes("alignment")) {
      alignment = alignmentXml(excel.alignment);
      open = setAttr(open, "applyAlignment", alignment ? "1" : null);
    }
    xf = `${open}${alignment}${rest}</xf>`;
    const id = this.push("cellXfs", xf);
    this.made.set(key, id);
    return id;
  }

  get changed(): boolean {
    return Object.values(this.added).some((list) => list.length > 0);
  }

  toXml(): string {
    let xml = this.xml;
    const append = (name: string, list: string[], before: string[]) => {
      if (!list.length) return;
      const re = new RegExp(`<${name}\\b([^>]*?)(/>|>([\\s\\S]*?)</${name}>)`);
      const m = re.exec(xml);
      if (m) {
        const inner = (m[3] ?? "") + list.join("");
        const total = (m[3] ?? "").length ? undefined : list.length;
        let open = `<${name}${m[1]}>`;
        const count = attrOf(open, "count");
        if (count !== null || total !== undefined)
          open = setAttr(open, "count", String(Number(count ?? 0) + list.length));
        xml = xml.replace(m[0], `${open}${inner}</${name}>`);
        return;
      }

      const block = `<${name} count="${list.length}">${list.join("")}</${name}>`;
      for (const next of before) {
        const at = xml.search(new RegExp(`<${next}\\b`));
        if (at >= 0) {
          xml = xml.slice(0, at) + block + xml.slice(at);
          return;
        }
      }
      xml = xml.replace(/<\/styleSheet>/, `${block}</styleSheet>`);
    };
    append("numFmts", this.added.numFmts, ["fonts", "fills", "borders", "cellStyleXfs", "cellXfs"]);
    append("fonts", this.added.fonts, ["fills"]);
    append("fills", this.added.fills, ["borders"]);
    append("borders", this.added.borders, ["cellStyleXfs", "cellXfs"]);
    append("cellXfs", this.added.cellXfs, ["cellStyles", "dxfs"]);
    return xml;
  }
}

const unescape = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");


const BUILTIN_FORMATS: Record<string, number> = {
  "0": 1,
  "0.00": 2,
  "#,##0": 3,
  "#,##0.00": 4,
  "0%": 9,
  "0.00%": 10,
  "0.00E+00": 11,
  "# ?/?": 12,
  "# ??/??": 13,
  "mm-dd-yy": 14,
  "d-mmm-yy": 15,
  "d-mmm": 16,
  "mmm-yy": 17,
  "h:mm AM/PM": 18,
  "h:mm:ss AM/PM": 19,
  "h:mm": 20,
  "h:mm:ss": 21,
  "m/d/yy h:mm": 22,
  "@": 49,
};

type Color = { argb?: string };
const colorXml = (tag: string, color: Color | undefined) =>
  color?.argb ? `<${tag} rgb="${color.argb}"/>` : "";

function fontXml(font: Record<string, unknown> | undefined): string {
  const f = font ?? {};
  let xml = "<font>";
  if (f.bold) xml += "<b/>";
  if (f.italic) xml += "<i/>";
  if (f.strike) xml += "<strike/>";
  if (f.underline) xml += f.underline === "double" ? '<u val="double"/>' : "<u/>";
  if (f.vertAlign) xml += `<vertAlign val="${f.vertAlign}"/>`;
  xml += `<sz val="${f.size ?? 11}"/>`;
  xml += colorXml("color", f.color as Color | undefined);
  xml += `<name val="${escapeXml(String(f.name ?? "Calibri"))}"/>`;
  return xml + "</font>";
}

function fillXml(fill: { fgColor?: Color } | undefined): string {
  if (!fill?.fgColor?.argb) return '<fill><patternFill patternType="none"/></fill>';
  return `<fill><patternFill patternType="solid"><fgColor rgb="${fill.fgColor.argb}"/><bgColor indexed="64"/></patternFill></fill>`;
}

function borderXml(border: Record<string, unknown> | undefined): string {
  const side = (tag: string, key: string) => {
    const b = border?.[key] as { style?: string; color?: Color } | undefined;
    return b?.style
      ? `<${tag} style="${b.style}">${colorXml("color", b.color)}</${tag}>`
      : `<${tag}/>`;
  };
  const diagonal = border?.diagonal as { up?: boolean; down?: boolean } | undefined;
  let open = "<border";
  if (diagonal?.up) open += ' diagonalUp="1"';
  if (diagonal?.down) open += ' diagonalDown="1"';
  return `${open}>${side("left", "left")}${side("right", "right")}${side("top", "top")}${side("bottom", "bottom")}${side("diagonal", "diagonal")}</border>`;
}

function alignmentXml(al: Record<string, unknown> | undefined): string {
  if (!al || !Object.keys(al).length) return "";
  let xml = "<alignment";
  if (al.horizontal) xml += ` horizontal="${al.horizontal}"`;
  if (al.vertical) xml += ` vertical="${al.vertical === "middle" ? "center" : al.vertical}"`;
  if (al.textRotation !== undefined)
    xml += ` textRotation="${al.textRotation === "vertical" ? 255 : al.textRotation}"`;
  if (al.wrapText) xml += ' wrapText="1"';
  if (al.indent) xml += ` indent="${al.indent}"`;
  return xml + "/>";
}


type CellPiece = { col: number; xml: string };
type RowPiece = { r: number; open: string; cells: CellPiece[]; touched: boolean };

function parseSheetData(inner: string): RowPiece[] {
  const rows: RowPiece[] = [];
  for (const m of inner.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const open = /^<row\b[^>]*?\/?>/.exec(m[0])![0].replace(/\/>$/, ">");
    const r = Number(attrOf(open, "r"));
    const cells: CellPiece[] = [];
    for (const c of (m[1] ?? "").matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) {
      const ref = attrOf(c[0], "r") ?? "";
      const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
      cells.push({ col: colIndex(letters), xml: c[0] });
    }
    rows.push({ r, open, cells, touched: false });
  }
  return rows;
}

const serializeRows = (rows: RowPiece[]) =>
  rows
    .map((row) => {
      if (!row.cells.length && !row.touched) return row.open.replace(/>$/, "/>");
      return `${row.open}${row.cells.map((c) => c.xml).join("")}</row>`;
    })
    .join("");

class PatchAbort extends Error {}

function cellXml(
  ref: string,
  cell: UniverCell | undefined,
  styleIndex: string | null,
  warnings: Set<string>,
): string | null {
  const s = styleIndex !== null && styleIndex !== "0" ? ` s="${styleIndex}"` : "";
  const v = cell?.v;
  const hasValue = v !== undefined && v !== null && v !== "";
  if (cell?.f) {
    if (cell.ref || cell.ft === 2) throw new PatchAbort("array formula");
    const formula = escapeXml(cell.f.replace(/^=/, ""));
    if (!hasValue) return `<c r="${ref}"${s}><f>${formula}</f></c>`;
    if (typeof v === "number") return `<c r="${ref}"${s}><f>${formula}</f><v>${v}</v></c>`;
    if (cell.t === 3) return `<c r="${ref}"${s} t="b"><f>${formula}</f><v>${v ? 1 : 0}</v></c>`;
    const text = String(v);
    const type = /^#(DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!)$/.test(text) ? "e" : "str";
    return `<c r="${ref}"${s} t="${type}"><f>${formula}</f><v>${escapeXml(text)}</v></c>`;
  }
  if (cell?.p?.body.textRuns?.length || cell?.p?.body.customRanges?.length)
    warnings.add("改过的富文本 / 带链接的单元格只保留了文字");
  if (!hasValue) return s ? `<c r="${ref}"${s}/>` : null;
  if (cell!.t === 3) return `<c r="${ref}"${s} t="b"><v>${v === 1 ? 1 : 0}</v></c>`;
  if (typeof v === "number" && cell!.t !== 1 && cell!.t !== 4)
    return `<c r="${ref}"${s}><v>${v}</v></c>`;
  const text = cell!.p ? cell!.p.body.dataStream.replace(/[\r\n]+$/, "") : String(v);
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}


function withNewValue(xml: string, cell: UniverCell): string {
  const v = cell.v;
  let open = /^<c\b[^>]*?\/?>/.exec(xml)![0].replace(/\/>$/, ">");
  const f = /<f\b[^>]*?(?:\/>|>[\s\S]*?<\/f>)/.exec(xml)?.[0] ?? "";
  if (v === undefined || v === null || v === "") return `${setAttr(open, "t", null)}${f}</c>`;
  let type: string | null = null;
  let text = String(v);
  if (typeof v !== "number") {
    if (cell.t === 3) {
      type = "b";
      text = v ? "1" : "0";
    } else type = /^#(DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!)$/.test(text) ? "e" : "str";
  }
  open = setAttr(open, "t", type);
  return `${open}${f}<v>${escapeXml(text)}</v></c>`;
}

function mergeXml(merges: UniverRange[]): string {
  if (!merges.length) return "";
  const refs = merges.map(
    (m) =>
      `<mergeCell ref="${colName(m.startColumn)}${m.startRow + 1}:${colName(m.endColumn)}${m.endRow + 1}"/>`,
  );
  return `<mergeCells count="${refs.length}">${refs.join("")}</mergeCells>`;
}


const AFTER_MERGES = [
  "phoneticPr",
  "conditionalFormatting",
  "dataValidations",
  "hyperlinks",
  "printOptions",
  "pageMargins",
  "pageSetup",
  "headerFooter",
  "rowBreaks",
  "colBreaks",
  "customProperties",
  "cellWatches",
  "ignoredErrors",
  "smartTags",
  "drawing",
  "legacyDrawing",
  "legacyDrawingHF",
  "picture",
  "oleObjects",
  "controls",
  "webPublishItems",
  "tableParts",
  "extLst",
];

function insertBefore(xml: string, block: string, names: string[], fallback: string): string {
  for (const name of names) {
    const at = xml.search(new RegExp(`<${name}\\b`));
    if (at >= 0) return xml.slice(0, at) + block + xml.slice(at);
  }
  return xml.replace(fallback, fallback + block);
}

type ColAttrs = Record<string, string>;

function patchCols(
  xml: string,
  baseline: UniverSheet,
  current: UniverSheet,
): { xml: string; changed: boolean } {
  const keys = new Set([
    ...Object.keys(baseline.columnData ?? {}),
    ...Object.keys(current.columnData ?? {}),
  ]);
  const changes = new Map<number, { w?: number; hd?: number }>();
  for (const key of keys) {
    const a = baseline.columnData?.[Number(key)];
    const b = current.columnData?.[Number(key)];
    if (canonical(a?.s) !== canonical(b?.s)) throw new PatchAbort("column style");
    if ((a?.w ?? null) !== (b?.w ?? null) || (a?.hd ?? 0) !== (b?.hd ?? 0))
      changes.set(Number(key), { w: b?.w, hd: b?.hd });
  }
  if (!changes.size) return { xml, changed: false };

  const perCol = new Map<number, ColAttrs>();
  const block = /<cols\b[^>]*>([\s\S]*?)<\/cols>/.exec(xml);
  for (const m of (block?.[1] ?? "").matchAll(/<col\b[^>]*\/>/g)) {
    const attrs: ColAttrs = {};
    for (const a of m[0].matchAll(/\s([\w:]+)="([^"]*)"/g)) attrs[a[1]!] = a[2]!;
    const min = Number(attrs.min);
    const max = Number(attrs.max);
    delete attrs.min;
    delete attrs.max;
    for (let c = min; c <= max && c - min < 16384; c++) perCol.set(c, { ...attrs });
  }
  const defaultWidth = pxToExcelWidth(current.defaultColumnWidth || 88);
  for (const [col, change] of changes) {
    const attrs = perCol.get(col + 1) ?? {};
    if (change.w) {
      attrs.width = String(pxToExcelWidth(change.w));
      attrs.customWidth = "1";
    } else if (!attrs.width) attrs.width = String(defaultWidth);
    if (change.hd) attrs.hidden = "1";
    else delete attrs.hidden;
    perCol.set(col + 1, attrs);
  }
  const cols = [...perCol.keys()].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < cols.length;) {
    const start = cols[i]!;
    const shape = canonical(perCol.get(start));
    let end = start;
    while (cols[i + 1] === end + 1 && canonical(perCol.get(end + 1)) === shape) {
      end++;
      i++;
    }
    i++;
    const attrs = Object.entries(perCol.get(start)!)
      .map(([k, v]) => ` ${k}="${v}"`)
      .join("");
    out.push(`<col min="${start}" max="${end}"${attrs}/>`);
  }
  const cols_xml = `<cols>${out.join("")}</cols>`;
  if (block) return { xml: xml.replace(block[0], cols_xml), changed: true };
  return { xml: xml.replace(/<sheetData\b/, `${cols_xml}<sheetData`), changed: true };
}

async function sheetPaths(zip: JSZip): Promise<Map<string, string>> {
  const book = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "";
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*\/>/g)) {
    const id = attrOf(m[0], "Id");
    const target = attrOf(m[0], "Target");
    if (id && target) targets.set(id, resolveTarget("xl/workbook.xml", target));
  }
  const out = new Map<string, string>();
  for (const m of book.matchAll(/<sheet\b[^>]*\/>/g)) {
    const name = attrOf(m[0], "name");
    const id = attrOf(m[0], "r:id");
    if (name !== null && id && targets.has(id)) out.set(unescape(name), targets.get(id)!);
  }
  return out;
}





export async function patchXlsx(
  original: Uint8Array,
  baseline: UniverWorkbook,
  current: UniverWorkbook,
): Promise<XlsxPatchResult | null> {
  try {
    return await patch(original, baseline, current);
  } catch (error) {
    if (error instanceof PatchAbort) return null;
    throw error;
  }
}

async function patch(
  original: Uint8Array,
  baseline: UniverWorkbook,
  current: UniverWorkbook,
): Promise<XlsxPatchResult> {
  if (canonical(baseline.sheetOrder) !== canonical(current.sheetOrder))
    throw new PatchAbort("sheets");
  const resources = (book: UniverWorkbook) =>
    canonical(
      Object.fromEntries((book.resources ?? []).map((r) => [r.name, r.data || null] as const)),
    );
  if (resources(baseline) !== resources(current)) throw new PatchAbort("resources");
  const zip = await JSZip.loadAsync(original);
  const paths = await sheetPaths(zip);
  const stylesXml = (await zip.file("xl/styles.xml")?.async("string")) ?? null;
  const styles = stylesXml ? new StyleSheet(stylesXml) : null;
  const warnings = new Set<string>();
  let cells = 0;
  let formulasTouched = false;
  let anything = false;


  const styleKeyOf =
    (book: UniverWorkbook, memo: Map<string, string>) => (cell: UniverCell | undefined) => {
      const id = cell?.s;
      if (typeof id !== "string") return canonical(styleOf(book, cell));
      let key = memo.get(id);
      if (key === undefined) memo.set(id, (key = canonical(styleOf(book, cell))));
      return key;
    };
  const styleKeyA = styleKeyOf(baseline, new Map());
  const styleKeyB = styleKeyOf(current, new Map());

  for (const id of current.sheetOrder) {
    const before = baseline.sheets[id];
    const after = current.sheets[id];
    if (!before || !after || before.name !== after.name) throw new PatchAbort("sheet name");
    if (sheetShape(before) !== sheetShape(after)) throw new PatchAbort("sheet props");
    const path = paths.get(after.name);
    if (!path) throw new PatchAbort("sheet path");

    const changedKeys: [number, number][] = [];
    const seen = new Set<string>();
    for (const book of [before, after])
      for (const [r, row] of Object.entries(book.cellData ?? {}))
        for (const c of Object.keys(row ?? {})) {
          const key = `${r}:${c}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const a = before.cellData?.[Number(r)]?.[Number(c)];
          const b = after.cellData?.[Number(r)]?.[Number(c)];
          if (a === b) continue;
          if (valueKey(a) === valueKey(b) && styleKeyA(a) === styleKeyB(b)) continue;
          changedKeys.push([Number(r), Number(c)]);
        }
    const rowKeys = new Set([
      ...Object.keys(before.rowData ?? {}),
      ...Object.keys(after.rowData ?? {}),
    ]);
    const rowsChanged = [...rowKeys].some((key) => {
      const a = before.rowData?.[Number(key)];
      const b = after.rowData?.[Number(key)];
      return canonical(a) !== canonical(b);
    });
    const mergesChanged = canonical(before.mergeData ?? []) !== canonical(after.mergeData ?? []);
    const colsMaybe = canonical(before.columnData ?? {}) !== canonical(after.columnData ?? {});
    if (!changedKeys.length && !rowsChanged && !mergesChanged && !colsMaybe) continue;
    let xml = (await zip.file(path)?.async("string")) ?? "";
    if (!new RegExp(`<worksheet\\b[^>]*xmlns="${MAIN}"`).test(xml))
      throw new PatchAbort("prefixed sheet");
    let changed = false;


    const block = /<sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/sheetData>)/.exec(xml);
    if (!block) throw new PatchAbort("no sheetData");
    const rows = parseSheetData(block[1] ?? "");
    const rowAt = new Map(rows.map((row) => [row.r, row]));


    let reuseMap: Map<string, string> | null = null;
    const reuse = () => {
      if (reuseMap) return reuseMap;
      reuseMap = new Map<string, string>();
      for (const row of rows)
        for (const xmlCell of row.cells) {
          const cell = before.cellData?.[row.r - 1]?.[xmlCell.col];
          if (!cell) continue;
          const s = attrOf(xmlCell.xml.split(">")[0]!, "s") ?? "0";
          const key = styleKeyA(cell);
          if (!reuseMap.has(key)) reuseMap.set(key, s);
        }
      return reuseMap;
    };
    for (const [r, c] of changedKeys) {
      const a = before.cellData?.[r]?.[c];
      const b = after.cellData?.[r]?.[c];
      const sa = styleOf(baseline, a);
      const sb = styleOf(current, b);
      const styleSame = styleKeyA(a) === styleKeyB(b);
      let row = rowAt.get(r + 1);
      if (!row) {
        row = { r: r + 1, open: `<row r="${r + 1}">`, cells: [], touched: true };
        rowAt.set(r + 1, row);
        rows.push(row);
        rows.sort((x, y) => x.r - y.r);
      }
      row.touched = true;
      row.open = setAttr(row.open, "spans", null);
      const at = row.cells.findIndex((x) => x.col === c);
      const old = at >= 0 ? row.cells[at]!.xml : null;
      const oldOpen = old ? /^<c\b[^>]*?\/?>/.exec(old)![0] : "";
      const oldS = old ? attrOf(oldOpen, "s") : null;
      const oldF = old ? (/<f\b[^>]*?(?:\/>|>[\s\S]*?<\/f>)/.exec(old)?.[0] ?? null) : null;
      let next: string | null;
      if (styleSame && old && oldF && a?.f && a.f === b?.f && canonical(a.p) === canonical(b?.p)) {
        next = withNewValue(old, b!);
      } else {
        if (oldF && /\st="(shared|array)"/.test(oldF) && /\sref="/.test(oldF))
          throw new PatchAbort("shared master");
        if (a?.f !== b?.f) formulasTouched = true;
        let s = oldS;
        if (!styleSame) {
          const hit = reuse().get(styleKeyB(b));
          if (hit !== undefined) s = hit;
          else if (styles) {
            const groups = (Object.keys(GROUPS) as Group[]).filter(
              (g) => pick(sa, GROUPS[g]) !== pick(sb, GROUPS[g]),
            );
            s = String(styles.xfFor(Number(oldS ?? 0), sb, groups));
            reuse().set(styleKeyB(b), s);
          }
        }
        next = cellXml(`${colName(c)}${r + 1}`, b, s, warnings);
      }
      if (next === null) {
        if (at >= 0) row.cells.splice(at, 1);
      } else if (at >= 0) row.cells[at] = { col: c, xml: next };
      else {
        row.cells.push({ col: c, xml: next });
        row.cells.sort((x, y) => x.col - y.col);
      }
      cells++;
      changed = true;
    }


    for (const key of rowsChanged ? rowKeys : []) {
      const a = before.rowData?.[Number(key)];
      const b = after.rowData?.[Number(key)];
      if (canonical(a?.s) !== canonical(b?.s)) throw new PatchAbort("row style");
      if ((a?.h ?? null) === (b?.h ?? null) && (a?.hd ?? 0) === (b?.hd ?? 0)) continue;
      const r = Number(key) + 1;
      let row = rowAt.get(r);
      if (!row) {
        row = { r, open: `<row r="${r}">`, cells: [], touched: true };
        rowAt.set(r, row);
        rows.push(row);
        rows.sort((x, y) => x.r - y.r);
      }
      row.touched = true;
      if (b?.h && b.h !== a?.h) {
        row.open = setAttr(row.open, "ht", String(pxToPoints(b.h)));
        row.open = setAttr(row.open, "customHeight", "1");
      }
      row.open = setAttr(row.open, "hidden", b?.hd ? "1" : null);
      changed = true;
    }
    if (changed) {
      const inner = serializeRows(rows);
      xml = xml.replace(block[0], `<sheetData>${inner}</sheetData>`);
    }


    if (mergesChanged) {
      const merges = mergeXml(after.mergeData ?? []);
      const existing = /<mergeCells\b[^>]*?(?:\/>|>[\s\S]*?<\/mergeCells>)/.exec(xml);
      if (existing) xml = xml.replace(existing[0], merges);
      else if (merges) xml = insertBefore(xml, merges, AFTER_MERGES, "</sheetData>");
      changed = true;
    }


    const cols = patchCols(xml, before, after);
    if (cols.changed) {
      xml = cols.xml;
      changed = true;
    }

    if (changed) {
      zip.file(path, xml);
      anything = true;
    }
  }

  if (!anything) return { bytes: original, cells: 0, warnings: [] };
  if (styles?.changed) zip.file("xl/styles.xml", styles.toXml());

  const book = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  let nextBook = book;
  if (/<calcPr\b[^>]*\/>/.test(book))
    nextBook = book.replace(/<calcPr\b[^>]*\/>/, (tag) => setAttr(tag, "fullCalcOnLoad", "1"));
  else {

    const ends = ["</definedNames>", "</externalReferences>", "</functionGroups>", "</sheets>"];
    const end = ends.find((tag) => book.includes(tag));
    if (end) nextBook = book.replace(end, `${end}<calcPr fullCalcOnLoad="1"/>`);
  }
  if (nextBook !== book) zip.file("xl/workbook.xml", nextBook);

  if (formulasTouched && zip.file("xl/calcChain.xml")) {
    zip.remove("xl/calcChain.xml");
    const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "";
    zip.file(
      "xl/_rels/workbook.xml.rels",
      rels.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, ""),
    );
    const types = (await zip.file("[Content_Types].xml")?.async("string")) ?? "";
    zip.file("[Content_Types].xml", types.replace(/<Override\b[^>]*calcChain[^>]*\/>/, ""));
  }
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { bytes, cells, warnings: [...warnings] };
}
