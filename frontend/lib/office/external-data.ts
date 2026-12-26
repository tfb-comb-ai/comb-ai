import type JSZip from "jszip";






export interface ExternalData {

  workbooks: string[];

  connections: string[];
}

const attr = (tag: string, name: string) =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const unescape = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

export async function externalDataOf(zip: JSZip): Promise<ExternalData | null> {
  const workbooks = new Set<string>();
  for (const path of Object.keys(zip.files)) {
    if (!/^xl\/externalLinks\/_rels\/[^/]+\.rels$/.test(path)) continue;
    const xml = (await zip.file(path)?.async("string")) ?? "";

    const tag = /<Relationship\b[^>]*externalLinkPath[^>]*>/.exec(xml)?.[0];
    const target = tag ? attr(tag, "Target") : null;
    if (target) workbooks.add(unescape(target).split(/[\\/]/).pop() || target);
  }
  const connections: string[] = [];
  const xml = (await zip.file("xl/connections.xml")?.async("string")) ?? "";
  for (const m of xml.matchAll(/<connection\b[^>]*>/g)) {
    const name = attr(m[0], "name");
    if (name) connections.push(unescape(name));
  }
  return workbooks.size || connections.length ? { workbooks: [...workbooks], connections } : null;
}
