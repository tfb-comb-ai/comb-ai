import type { FidelityReport } from "@/components/office/editor-types";












export type CraftMessage = { title?: unknown; text?: unknown } | null | undefined;
export type CraftLabels = { cfCells: string; cfX14: string; externalLinks: string };

const KNOWN: { key: keyof CraftLabels; lost: boolean; re: RegExp }[] = [
  {
    key: "cfCells",
    lost: true,
    re: /^conditional formats past [\d,]+ kept range cells were dropped/i,
  },
  { key: "cfX14", lost: true, re: /Excel 2010 conditional format extension/i },
  { key: "externalLinks", lost: false, re: /^links to external workbooks were kept/i },
];
const LOST =
  /dropped|skipped|not imported|could not be read|not supported|not retained|left empty/i;
const KEPT = /\bkept\b|\bkeeps\b/i;
const SUMMARY = /^\d[\d,]* items? in this file (?:was|were) handled differently\.\s*First:\s*/i;

export function craftReport(message: CraftMessage, labels: CraftLabels): FidelityReport {
  const text = typeof message?.text === "string" ? message.text : "";
  const dropped: { feature: string; where: string }[] = [];
  const warnings: { feature: string; where: string }[] = [];
  const seen = new Set<string>();
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(SUMMARY, "");
    if (!line) continue;
    const known = KNOWN.find((k) => k.re.test(line));
    const feature = (known ? labels[known.key] : line).slice(0, 200);
    const lost = known ? known.lost : LOST.test(line) && !KEPT.test(line);
    if (seen.has(feature)) continue;
    seen.add(feature);
    (lost ? dropped : warnings).push({ feature, where: line.slice(0, 200) });
    if (seen.size >= 20) break;
  }
  return { dropped, warnings };
}
