import JSZip from "jszip";









export const LOSSY_FEATURES = [
  "vba",
  "smartart",
  "embedded",
  "ole",
  "activex",
  "ink",
  "drawing-group",
  "revisions",
] as const;
export type LossyFeature = (typeof LOSSY_FEATURES)[number];
export type LossyHit = { feature: LossyFeature; parts: string[] };

const MAX_PARTS = 20;

export async function scanLossy(bytes: Uint8Array): Promise<LossyHit[]> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return [];
  }
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir);
  const hits = new Map<LossyFeature, Set<string>>();
  const add = (feature: LossyFeature, part: string) => {
    const set = hits.get(feature) ?? new Set<string>();
    if (set.size < MAX_PARTS) set.add(part.slice(0, 200));
    hits.set(feature, set);
  };

  const chartData = new Set<string>();
  for (const name of names.filter((n) => /charts\/_rels\/chart\d+\.xml\.rels$/.test(n))) {
    const xml = await zip.file(name)!.async("string");
    const dir = name.replace(/_rels\/[^/]+$/, "");
    for (const m of xml.matchAll(/Target="([^"]+)"/g)) {
      const target = m[1]!;
      chartData.add(
        target.startsWith("/")
          ? target.slice(1)
          : new URL(target, `http://x/${dir}`).pathname.slice(1),
      );
    }
  }
  const types = (await zip.file("[Content_Types].xml")?.async("string")) ?? "";
  if (/macroEnabled/i.test(types)) add("vba", "[Content_Types].xml");
  for (const name of names) {
    if (/vbaProject\.bin$/i.test(name)) add("vba", name);
    if (/\/diagrams\/(data|layout|drawing|colors|quickStyle)\d*\.xml$/i.test(name))
      add("smartart", name);
    if (/\/embeddings\//i.test(name) && !chartData.has(name)) add("embedded", name);
    if (/\/activeX\//i.test(name)) add("activex", name);
    if (/\/ink\//i.test(name)) add("ink", name);
  }
  for (const name of names.filter((n) => /(document|sheet\d+|slide\d+)\.xml$/.test(n))) {
    const xml = await zip.file(name)!.async("string");
    if (/<(o:OLEObject|p:oleObj|oleObject)\b/.test(xml)) add("ole", name);
    if (/<mc:AlternateContent/.test(xml) && /<(wps|wpg):/.test(xml)) add("drawing-group", name);
    if (/<w:(ins|del)\b/.test(xml)) add("revisions", name);
    if (/dgm:relIds/.test(xml)) add("smartart", name);
  }
  return LOSSY_FEATURES.filter((f) => hits.has(f)).map((feature) => ({
    feature,
    parts: [...hits.get(feature)!],
  }));
}
