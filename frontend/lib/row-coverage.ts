




import type { CodeRowCoverage, SemanticModelDraft } from "./contracts.gen";
import { cubes } from "./semantic-model";
import { cubeLabel } from "./view-columns";


export type CoverageRun = { key: string; result: CodeRowCoverage };


export const coverageKey = (previewKey: string, choiceKey: string) => `${previewKey}\n${choiceKey}`;





export const coverageStale = (
  run: CoverageRun | undefined,
  host: { dirty: boolean; key: string },
  choiceKey: string,
): boolean => !!run && (host.dirty || run.key !== coverageKey(host.key, choiceKey));


export type CoverageLine =
  | { kind: "ok"; policy: string | null; member: string }
  | { kind: "unreachable"; member: string; tables: string[]; detail: string }
  | { kind: "unrestricted" }
  | { kind: "unset" }

  | { kind: "nothing" }
  | { kind: "error"; message: string };


export function tableLabels(draft: SemanticModelDraft, names: string[]): string[] {
  const all = cubes(draft);
  return names.map((name) => {
    const cube = all.find((c) => c.name === name);
    return cubeLabel({ name, title: typeof cube?.title === "string" ? cube.title : undefined });
  });
}





export function coverageLine(
  result: CodeRowCoverage | undefined,
  view: string,
  draft: SemanticModelDraft,
  memberName: (member: string) => string,
): CoverageLine | null {

  const lines = result?.views.filter((item) => item.view === view) ?? [];
  const found = lines.find((item) => item.status !== "ok") ?? lines[0];
  if (!found) return null;
  const member = memberName(found.member ?? "");
  switch (found.status) {
    case "ok":
      if (lines.length > 1)
        return {
          kind: "ok",
          policy: lines.map((item) => item.policy_name ?? "").join("、"),
          member: lines.map((item) => memberName(item.member ?? "")).join("、"),
        };
      return { kind: "ok", policy: found.policy_name ?? null, member };
    case "unreachable":
      return {
        kind: "unreachable",
        member,
        tables: tableLabels(draft, found.unreachable_tables ?? []),
        detail: found.message ?? "",
      };
    case "unrestricted":
      return { kind: "unrestricted" };
    case "unset":
      return { kind: "unset" };
    case "nothing_to_check":
      return { kind: "nothing" };
    default:
      return { kind: "error", message: found.message ?? "" };
  }
}





export function ambiguityLines(
  result: CodeRowCoverage | undefined,
  view: string,
  draft: SemanticModelDraft,
): string[] {
  const found = result?.views.filter((item) => item.view === view) ?? [];
  return found
    .flatMap((item) => Object.values(item.ambiguous ?? {}))
    .map((paths) => paths.map((path) => tableLabels(draft, path).join(" → ")).join(" / "));
}
