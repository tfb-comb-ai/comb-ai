







import { translate } from "@/i18n/runtime";
import type { CodeResourceRef } from "@/lib/contracts.gen";
import { kindLabel } from "@/lib/problems";

export const deleteDependentsText = {
  title: (v0: number) => translate("host:m_f5e147627ff4", { v0 }),
  description: (v0: string) => translate("host:m_21eac35822e0", { v0 }),
  confirm: () => translate("host:m_dcb19c6c7181"),
  blocked: (v0: string, v1: string) => translate("host:m_c48629b827d4", { v0, v1 }),
};


const ORDER = [
  "dashboard",
  "chart",
  "graphic",
  "perspective",
  "dataapp",
  "model",
  "workflow",
  "dataset",
  "table",
];
export const deletionRank = (kind: string) => {
  const rank = ORDER.indexOf(kind);
  return rank < 0 ? ORDER.length : rank;
};

export const REPORT_KINDS = new Set(["chart", "dashboard", "graphic", "perspective", "dataapp"]);

export const refKey = (ref: { kind: string; code: string }) => `${ref.kind}:${ref.code}`;


export function collectDependents(
  targets: { kind: string; code: string }[],
  downstream: CodeResourceRef[][],
): CodeResourceRef[] {
  const own = new Set(targets.map(refKey));
  const found = new Map<string, CodeResourceRef>();
  for (const refs of downstream)
    for (const ref of refs) if (!own.has(refKey(ref))) found.set(refKey(ref), ref);
  return [...found.values()].sort(
    (a, b) => deletionRank(a.kind) - deletionRank(b.kind) || a.name.localeCompare(b.name, "zh-CN"),
  );
}


export function describeRefs(refs: CodeResourceRef[], limit = 8): string {
  const shown = refs
    .slice(0, limit)
    .map((ref) => `${kindLabel(ref.kind)}「${ref.name || ref.code}」`);
  const rest = refs.length - shown.length;
  return rest > 0 ? `${shown.join("、")} …(+${rest})` : shown.join("、");
}
