




import type { CodeProblem, PublishedSemanticModel } from "./contracts.gen";
import type { Rename } from "./rename-follow";

const FIXABLE = new Set(["dimension", "metric", "filter", "sorting", "custom_metric"]);
const FIXABLE_KINDS = new Set(["chart", "dashboard"]);

const GRAINS = ["raw", "day", "week", "month", "quarter", "year"];


export const canFix = (p: Pick<CodeProblem, "kind" | "error_type" | "field" | "explore">) =>
  FIXABLE_KINDS.has(p.kind) && FIXABLE.has(p.error_type) && !!p.field && !!p.explore;

export type Target = { kind: string; code: string; name: string };


export function sameReferences(problems: CodeProblem[], problem: CodeProblem): Target[] {
  const out = new Map<string, Target>();
  out.set(`${problem.kind}:${problem.code}`, {
    kind: problem.kind,
    code: problem.code,
    name: problem.name,
  });
  for (const p of problems) {
    if (!canFix(p) || p.field !== problem.field || p.explore !== problem.explore) continue;
    const key = `${p.kind}:${p.code}`;
    if (!out.has(key)) out.set(key, { kind: p.kind, code: p.code, name: p.name });
  }
  return [...out.values()];
}

export type FieldOption = { id: string; label: string; type: "dimension" | "metric" };





export function fieldOptions(
  model: Pick<PublishedSemanticModel, "members"> | undefined,
  view: string,
  missing: string,
): FieldOption[] {
  const members = model?.members.find((v) => v.name === view);
  if (!members) return [];
  const grain = GRAINS.find((g) => missing.endsWith(`_${g}`));
  return [
    ...members.dimensions.map((d) => ({
      id: `${view}_${d.name}${d.type === "time" && grain ? `_${grain}` : ""}`,
      label: d.label || d.name,
      type: "dimension" as const,
    })),
    ...members.measures.map((m) => ({
      id: `${view}_${m.name}`,
      label: m.label || m.name,
      type: "metric" as const,
    })),
  ];
}


export const exploreParts = (explore: string) => {
  const at = explore.indexOf("__");
  return { model: explore.slice(0, at), view: explore.slice(at + 2) };
};


export const fixRename = (problem: Pick<CodeProblem, "explore" | "field">, to: string): Rename => ({
  explore: problem.explore ?? "",
  type: "field",
  from: problem.field ?? "",
  to,
});






export const findModel = <T extends { id: string; space_id?: string | null }>(
  models: T[] | undefined,
  code: string,
  spaceId: string,
) =>
  models?.find(
    (m) =>
      (!m.space_id || m.space_id === spaceId) &&
      (m.id === code || m.id.replace(/__[0-9a-f]{8}$/, "") === code),
  );

type Doc = { definition: unknown; files: Record<string, string> };
export type FixPreview = {
  target: Target;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  base?: Record<string, string>;
  changed: boolean;
  error?: string;
};





export async function previewFix(
  targets: Target[],
  rename: Rename,
  read: (kind: string, code: string) => Promise<Doc | null>,
  rewrite: (
    kind: string,
    definition: Record<string, unknown>,
    renames: Rename[],
  ) => Promise<{ definition: Record<string, unknown>; changed: boolean; error?: string }>,
): Promise<FixPreview[]> {
  const out: FixPreview[] = [];
  for (const target of targets) {
    try {
      const doc = await read(target.kind, target.code);
      if (!doc) throw new Error("读不到这份报表");
      const before = doc.definition as Record<string, unknown>;
      const result = await rewrite(target.kind, before, [rename]);
      if (result.error) throw new Error(result.error);
      out.push({
        target,
        before,
        after: result.definition,
        base: doc.files,
        changed: result.changed,
      });
    } catch (error) {
      out.push({
        target,
        changed: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return out;
}
