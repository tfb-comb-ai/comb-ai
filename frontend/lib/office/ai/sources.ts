






import JSZip from "jszip";

const parseXml = (text: string): Document => {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const error = doc.getElementsByTagName("parsererror")[0];
  if (error) throw new Error(`Invalid XML: ${error.textContent?.slice(0, 200)}`);
  return doc;
};
const serializeXml = (node: Node): string => new XMLSerializer().serializeToString(node);

export interface SheetSource {
  sheet: string;

  range: string;
  query_id: string;

  columns?: string[];

  header: boolean;

  request: Record<string, unknown> | null;

  at: string;
}

export const SOURCES_PROPERTY = "shuzi.sources";
const MAX_SOURCES = 30;
const CUSTOM = "docProps/custom.xml";
const NS = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties";
const VT = "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes";
const FMTID = "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}";
const REL_CUSTOM =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const isSource = (value: unknown): value is SheetSource => {
  const v = value as SheetSource;
  return (
    !!v &&
    typeof v.sheet === "string" &&
    typeof v.range === "string" &&
    typeof v.query_id === "string" &&
    typeof v.at === "string"
  );
};


export async function readSources(bytes: Uint8Array | JSZip): Promise<SheetSource[]> {
  const zip = bytes instanceof JSZip ? bytes : await JSZip.loadAsync(bytes);
  const xml = await zip.file(CUSTOM)?.async("string");
  if (!xml) return [];
  try {
    const doc = parseXml(xml);
    const prop = [...doc.getElementsByTagNameNS(NS, "property")].find(
      (p) => p.getAttribute("name") === SOURCES_PROPERTY,
    );
    const text = prop?.textContent;
    if (!text) return [];
    const value = JSON.parse(text) as unknown;
    return Array.isArray(value) ? value.filter(isSource) : [];
  } catch {
    return [];
  }
}






export async function writeSources(
  zip: JSZip,
  added: SheetSource[],
  replaced: SheetSource[] = [],
): Promise<void> {
  const existing = await readSources(zip);
  const key = (s: SheetSource) => `${s.sheet}!${s.range}`;
  const merged = new Map(existing.map((s) => [key(s), s]));
  for (const s of replaced) merged.delete(key(s));
  for (const s of added) merged.set(key(s), s);
  const list = [...merged.values()].slice(-MAX_SOURCES);
  const xml = await zip.file(CUSTOM)?.async("string");
  const doc = parseXml(xml ?? `<Properties xmlns="${NS}" xmlns:vt="${VT}"/>`);
  const root = doc.documentElement;
  const props = [...doc.getElementsByTagNameNS(NS, "property")];
  let prop = props.find((p) => p.getAttribute("name") === SOURCES_PROPERTY);
  if (!prop) {
    const pids = props.map((p) => Number(p.getAttribute("pid")) || 1);
    prop = doc.createElementNS(NS, "property");
    prop.setAttribute("fmtid", FMTID);
    prop.setAttribute("pid", String(Math.max(1, ...pids) + 1));
    prop.setAttribute("name", SOURCES_PROPERTY);
    root.appendChild(prop);
  }
  while (prop.firstChild) prop.removeChild(prop.firstChild);
  const value = doc.createElementNS(VT, "vt:lpwstr");
  value.textContent = JSON.stringify(list);
  prop.appendChild(value);
  zip.file(CUSTOM, DECL + serializeXml(root));
  if (xml) return;
  const relsPath = "_rels/.rels";
  const rels = parseXml(
    (await zip.file(relsPath)?.async("string")) ?? `<Relationships xmlns="${PKG_REL}"/>`,
  );
  const relNodes = [...rels.getElementsByTagNameNS(PKG_REL, "Relationship")];
  if (!relNodes.some((r) => r.getAttribute("Type") === REL_CUSTOM)) {
    const ids = new Set(relNodes.map((r) => r.getAttribute("Id")));
    let n = relNodes.length + 1;
    while (ids.has(`rId${n}`)) n++;
    const rel = rels.createElementNS(PKG_REL, "Relationship");
    rel.setAttribute("Id", `rId${n}`);
    rel.setAttribute("Type", REL_CUSTOM);
    rel.setAttribute("Target", CUSTOM);
    rels.documentElement.appendChild(rel);
    zip.file(relsPath, DECL + serializeXml(rels.documentElement));
  }
  const types = parseXml(await zip.file("[Content_Types].xml")!.async("string"));
  const overrides = [...types.getElementsByTagNameNS(CT, "Override")];
  if (!overrides.some((o) => o.getAttribute("PartName") === `/${CUSTOM}`)) {
    const node = types.createElementNS(CT, "Override");
    node.setAttribute("PartName", `/${CUSTOM}`);
    node.setAttribute(
      "ContentType",
      "application/vnd.openxmlformats-officedocument.custom-properties+xml",
    );
    types.documentElement.appendChild(node);
    zip.file("[Content_Types].xml", DECL + serializeXml(types.documentElement));
  }
}

export type Rows = Record<string, unknown>[];

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const MIDNIGHT = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.0+)?$/;






export function cellOf(column: string, value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  if (typeof value !== "string") return String(value);
  if (PLAIN_NUMBER.test(value)) return Number(value);
  const m = MIDNIGHT.exec(value);
  if (!m) return value;
  const [, y, mo, d] = m;
  const grain = column.slice(column.lastIndexOf(".") + 1);
  if (grain === "hour" || grain === "minute" || grain === "second") return value;
  if (grain === "year") return y;
  if (grain === "quarter") return `${y}Q${Math.floor((Number(mo) - 1) / 3) + 1}`;
  if (grain === "month") return `${y}-${mo}`;
  return `${y}-${mo}-${d}`;
}





export function valuesFromRows(rows: Rows, columns: string[]): (string | number | null)[][] {
  return rows.map((row) => columns.map((column) => cellOf(column, row[column])));
}
