import type { OoxmlPackage } from "./vendor/what-iff/shared/ooxml";

const XDR = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";


export function relativeTarget(relsPath: string, absolute: string): string {
  const owner = relsPath.replace(/_rels\/([^/]+)\.rels$/, "$1");
  const dir =
    relsPath === "_rels/.rels" || !owner.includes("/")
      ? ""
      : owner.slice(0, owner.lastIndexOf("/") + 1);
  const from = dir.split("/").filter(Boolean);
  const to = absolute.replace(/^\//, "").split("/");
  let i = 0;
  while (i < from.length && from[i] === to[i]) i++;
  return [...from.slice(i).map(() => ".."), ...to.slice(i)].join("/");
}







export async function prepareForExcelJS(pkg: OoxmlPackage): Promise<boolean> {
  let changed = false;
  for (const path of pkg.paths()) {
    if (!path.endsWith(".rels")) continue;
    const xml = await pkg.text(path);
    if (!xml || !xml.includes('Target="/')) continue;
    pkg.put(
      path,
      xml.replace(
        /Target="(\/[^"]+)"/g,
        (_match, target: string) => `Target="${relativeTarget(path, target)}"`,
      ),
    );
    changed = true;
  }
  for (const path of pkg.paths()) {
    if (!/^xl\/drawings\/[^/]+\.xml$/.test(path)) continue;
    const xml = await pkg.text(path);
    if (!xml || !xml.includes(`xmlns="${XDR}"`)) continue;

    pkg.put(
      path,
      xml
        .replace(`xmlns="${XDR}"`, `xmlns:xdr="${XDR}"`)
        .replace(/<(\/?)([A-Za-z][\w]*)(?=[\s>/])/g, "<$1xdr:$2"),
    );
    changed = true;
  }
  return changed;
}
