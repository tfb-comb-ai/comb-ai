





import type { CodeFailureIssue } from "@/lib/contracts.gen";

export type MemberKind = "dimension" | "measure" | "segment";

export interface IssueEntry {

  memberKind?: MemberKind;
  member?: string;

  where: string;
  message: string;
  code: string;
  severity: CodeFailureIssue["severity"];

  views: string[];
}

export type SectionKind = "cube" | "view" | "file" | "other";

export interface IssueSection {
  kind: SectionKind;

  name: string;
  entries: IssueEntry[];
}

export interface IssueGroup {
  resourceKind: string;
  resourceCode: string;
  resourceName: string;
  count: number;
  sections: IssueSection[];
}

const MEMBER_KINDS: Record<string, MemberKind> = {
  dimensions: "dimension",
  measures: "measure",
  segments: "segment",
};
const SECTION_RANK: Record<SectionKind, number> = { cube: 0, view: 1, file: 2, other: 3 };

function locate(issue: CodeFailureIssue): { kind: SectionKind; name: string; entry: IssueEntry } {
  const path = issue.path ?? [];
  const entry: IssueEntry = {
    where: "",
    message: issue.message,
    code: issue.code ?? "",
    severity: issue.severity ?? "error",
    views: issue.views ?? [],
  };
  if (issue.resource_kind === "model" && (path[0] === "cubes" || path[0] === "views")) {
    const [head, name, ...rest] = path;
    const kind: SectionKind = head === "cubes" ? "cube" : "view";
    const memberKind = kind === "cube" ? MEMBER_KINDS[rest[0] ?? ""] : undefined;
    if (memberKind && rest[1] !== undefined) {
      entry.memberKind = memberKind;
      entry.member = rest[1];
      entry.where = rest.slice(2).join(".");
    } else entry.where = rest.join(".");
    return { kind, name: name ?? "", entry };
  }
  if (path.length === 1) return { kind: "file", name: path[0], entry };
  return { kind: "other", name: path.join(" / "), entry };
}

export function groupFailureIssues(issues: readonly CodeFailureIssue[]): IssueGroup[] {
  const groups = new Map<string, IssueGroup>();
  for (const issue of issues) {
    const key = `${issue.resource_kind}\u0000${issue.resource_code}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        resourceKind: issue.resource_kind,
        resourceCode: issue.resource_code,
        resourceName: issue.resource_name ?? "",
        count: 0,
        sections: [],
      };
      groups.set(key, group);
    }
    const { kind, name, entry } = locate(issue);
    let section = group.sections.find((s) => s.kind === kind && s.name === name);
    if (!section) {
      section = { kind, name, entries: [] };
      group.sections.push(section);
    }
    section.entries.push(entry);
    group.count += 1;
    group.resourceName ||= issue.resource_name ?? "";
  }
  for (const group of groups.values())
    group.sections.sort((a, b) => SECTION_RANK[a.kind] - SECTION_RANK[b.kind]);
  return [...groups.values()];
}
