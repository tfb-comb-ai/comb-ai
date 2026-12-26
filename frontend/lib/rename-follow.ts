





import type { CodeApplyCheck, CodeApplyItem, CodeResourceDocument } from "./contracts.gen";

type Definition = Record<string, unknown>;
export type Rename = { explore: string; type: "field" | "view"; from: string; to: string };
export type Rewrite = (
  kind: string,
  definition: Definition,
  renames: Rename[],
) => Promise<{ definition: Definition; changed: boolean; error?: string }>;
export type ReadLive = (kind: string, code: string) => Promise<CodeResourceDocument | null>;

export type Prepared = {
  followers: CodeApplyItem[];

  failed: { kind: string; code: string; error: string }[];
};


export const renamesOf = (check: Pick<CodeApplyCheck, "renames">): Rename[] =>
  (check.renames ?? []).map((r) => ({ explore: r.explore, type: r.type, from: r.old, to: r.new }));


export const needsFollowers = (check: Pick<CodeApplyCheck, "renames" | "follow">) =>
  (check.renames ?? []).length > 0 && (check.follow ?? []).some((f) => !f.auto);

export async function prepareFollowers(
  check: Pick<CodeApplyCheck, "renames" | "follow">,
  read: ReadLive,
  rewrite: Rewrite,
): Promise<Prepared> {
  const renames = renamesOf(check);
  const followers: CodeApplyItem[] = [];
  const failed: Prepared["failed"] = [];
  for (const target of (check.follow ?? []).filter((f) => !f.auto)) {
    try {
      const doc = await read(target.kind, target.code);
      if (!doc) throw new Error("读不到线上的定义");
      const result = await rewrite(target.kind, doc.definition as Definition, renames);
      if (result.error) throw new Error(result.error);
      if (!result.changed) continue;
      followers.push({
        kind: target.kind as CodeApplyItem["kind"],
        code: target.code,
        op: "save",
        definition: result.definition,
        base: doc.files,
      } as CodeApplyItem);
    } catch (error) {
      failed.push({
        kind: target.kind,
        code: target.code,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { followers, failed };
}
