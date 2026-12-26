








import type { FidelityReport } from "@/components/office/editor-types";
import type { OfficeFormat } from "./formats";
import type { LossyHit } from "./lossy-scan";


export const UNCHECKED = "unchecked";





export function webLoss(
  format: OfficeFormat,
  hits: readonly LossyHit[] | null,
  report: FidelityReport,
): { gate: boolean; features: string[] } {
  if (format === "md") return { gate: false, features: [] };
  const rewrites = format === "docx" || format === "pptx";
  const features = [
    ...new Set([
      ...(hits === null ? (rewrites ? [UNCHECKED] : []) : hits.map((hit) => hit.feature as string)),
      ...(rewrites ? report.dropped.map((d) => d.feature) : []),
    ]),
  ];
  return { gate: rewrites && features.length > 0, features };
}
