






export type DeckThumb = { slide: number; url: string };
export type DeckFinding = {
  code: string;
  severity: "warning" | "error";

  slide: number | null;
  message: string;
};
export type DeckResult =
  | {
      created: true;
      artifactId: string;
      version: number;
      name: string;
      title: string;
      slides: number;
      rendered: boolean;

      reason: string;
      thumbnails: DeckThumb[];
      findings: DeckFinding[];
    }
  | { created: false; error: string };


const THUMB_URL =
  /^\/api\/v1\/assistant\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/previews\/[0-9a-f]{64}$/;

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const posInt = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

export function deckResultOf(output: unknown): DeckResult | null {
  const out = record(output);
  if (!out) return null;
  if (out.created === false) return { created: false, error: str(out.error) };
  if (out.created !== true || !str(out.artifact_id)) return null;
  const render = record(out.render);
  const rendered = render?.status === "ok";
  const thumbnails = rendered && Array.isArray(out.thumbnails) ? out.thumbnails : [];
  const findings = Array.isArray(out.findings) ? out.findings : [];
  return {
    created: true,
    artifactId: str(out.artifact_id),
    version: posInt(out.version) ?? 1,
    name: str(out.name) || str(out.title),
    title: str(out.title),
    slides: posInt(out.slides) ?? 0,
    rendered,
    reason: rendered ? "" : str(render?.reason),
    thumbnails: thumbnails.flatMap((raw) => {
      const t = record(raw);
      const slide = posInt(t?.slide);
      const url = str(t?.url);
      return slide && THUMB_URL.test(url) ? [{ slide, url }] : [];
    }),
    findings: findings.flatMap((raw) => {
      const f = record(raw);
      const message = str(f?.message);
      if (!f || !message) return [];
      return [
        {
          code: str(f.code),
          severity: f.severity === "error" ? "error" : "warning",
          slide: posInt(f.slide),
          message,
        } satisfies DeckFinding,
      ];
    }),
  };
}


export function findingsBySlide(
  findings: DeckFinding[],
): { slide: number | null; items: DeckFinding[] }[] {
  const groups = new Map<number | null, DeckFinding[]>();
  for (const f of findings) groups.set(f.slide, [...(groups.get(f.slide) ?? []), f]);
  return [...groups.entries()]
    .sort(([a], [b]) => (a ?? 0) - (b ?? 0))
    .map(([slide, items]) => ({ slide, items }));
}
