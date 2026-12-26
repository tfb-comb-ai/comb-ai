"use client";

import { useQuery } from "@tanstack/react-query";

import { translate } from "@/i18n/runtime";

import { api } from "./api";
import { editorHref } from "./assistant/proposal-view";
import { codeApi } from "./code-repo";
import type { CodeProblem, CodeProblems } from "./contracts.gen";





export function useProblems(spaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["code", "problems", spaceId],
    queryFn: ({ signal }) => api.get<CodeProblems>(codeApi(spaceId, "/problems"), signal),
    enabled: enabled && !!spaceId,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export const text = {
  title: () => translate("host:m_33a8618cb671"),
  count: (v0: number | string) => translate("host:m_d5bfe3d8aadf", { v0 }),
  dialogTitle: () => translate("host:m_bc6f49474f41"),
  intro: () => translate("host:m_2a3b1fef8046"),
  empty: () => translate("host:m_93defa214f58"),
  all: () => translate("host:m_5c55a67935af"),
  reports: () => translate("host:m_902b4f14042a"),
  models: () => translate("host:m_064198a63177"),
  open: () => translate("host:m_c771248e511f"),
  loading: () => translate("host:m_6b72c3d6855c"),
  failed: (v0: string) => translate("host:m_e3f82a62325b", { v0 }),
  checked: (v0: string, v1: string) => translate("host:m_2bb7987f73a4", { v0, v1 }),
  neverPublished: () => translate("host:m_085c7526a0c8"),
  accessTitle: () => translate("host:m_bc4b20f892d0"),
  accessIntro: () => translate("host:m_9fa0d14d4457"),
  accessGroup: () => translate("host:m_52b02e711cef"),
  accessOverride: () => translate("host:m_c2952a5ffcc3"),
  accessRowPolicy: () => translate("host:m_58c5944aa4e2"),
  accessFix: () => translate("host:m_a7e9f67714ed"),
};

const KIND_LABEL: Record<string, () => string> = {
  chart: () => translate("host:m_8cb443ab8379"),
  dashboard: () => translate("host:m_0072da457a09"),
  graphic: () => translate("host:m_999a7229a7f5"),
  perspective: () => translate("host:m_b2c47bafe303"),
  model: () => translate("host:m_0dcd014156b8"),
  dataset: () => translate("host:m_bc51fb4e2e35"),
  table: () => translate("host:m_50deb1eeba2e"),
  dataapp: () => translate("host:m_78e74838ab3d"),
  workflow: () => translate("host:m_c71d0bca46eb"),
  script: () => translate("host:m_5d4f709636ee"),
};

export const kindLabel = (kind: string) => KIND_LABEL[kind]?.() ?? kind;

export const REPORT_KINDS = new Set(["chart", "dashboard", "graphic", "perspective", "dataapp"]);

export type ProblemFilter = "all" | "reports" | "models";

export type ProblemGroup = {
  kind: CodeProblem["kind"];
  code: string;
  name: string;
  problems: CodeProblem[];
};


export function groupProblems(
  problems: CodeProblem[],
  filter: ProblemFilter = "all",
): ProblemGroup[] {
  const groups = new Map<string, ProblemGroup>();
  for (const problem of problems) {
    const isReport = REPORT_KINDS.has(problem.kind);
    if (filter === "reports" && !isReport) continue;
    if (filter === "models" && isReport) continue;
    const key = `${problem.kind}:${problem.code}`;
    const group = groups.get(key) ?? {
      kind: problem.kind,
      code: problem.code,
      name: problem.name,
      problems: [],
    };
    group.problems.push(problem);
    groups.set(key, group);
  }
  return [...groups.values()];
}





export function problemHref(kind: string, code: string, reportFileId?: string): string {
  if (kind === "model" || kind === "dataset") return editorHref(kind, code);
  if (REPORT_KINDS.has(kind)) return editorHref(kind, code, reportFileId);
  return "/code";
}


export function problemsByResource(problems: readonly CodeProblem[] | undefined) {
  const map = new Map<string, CodeProblem[]>();
  for (const problem of problems ?? []) {
    const key = `${problem.kind}:${problem.code}`;
    map.set(key, [...(map.get(key) ?? []), problem]);
  }
  return map;
}





export function problemHint(
  problems: readonly CodeProblem[],
  checkedCommit: string | null | undefined,
  checkedAt: string,
): string {
  const lines = [problems[0]?.message ?? ""];
  if (problems.length > 1) lines.push(text.count(problems.length));
  if (checkedCommit) lines.push(text.checked(checkedCommit.slice(0, 7), checkedAt));
  return lines.filter(Boolean).join("\n");
}
