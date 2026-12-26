"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import { translate } from "@/i18n/runtime";

import { api } from "./api";
import type { CodeResourceKind } from "./code-change";
import { codeApi } from "./code-repo";
import type { CodeActivityItem } from "./contracts.gen";
import { recordStatus, type RecordStatus } from "./publish-history";







export const ACTIVITY_PAGE = 20;

export type ActivityFilter = { kind: string; code: string } | null;


export function activityPath(spaceId: string, filter: ActivityFilter, before = ""): string {
  const query = new URLSearchParams({ limit: String(ACTIVITY_PAGE) });
  if (filter) {
    query.set("kind", filter.kind);
    query.set("code", filter.code);
  }
  if (before) query.set("before", before);
  return codeApi(spaceId, `/activity?${query}`);
}


export const nextBefore = (page: CodeActivityItem[]) =>
  page.length < ACTIVITY_PAGE ? undefined : page[page.length - 1].at;





export type ActivityStatus = RecordStatus | "applied" | "queued" | "compiling" | "switching";

export function activityStatus(item: CodeActivityItem): ActivityStatus {
  if (item.type === "publish" && item.publish) return recordStatus(item.publish);
  const record = item.apply;
  if (record?.state === "failed" || record?.state === "stale") return "failed";
  if (record?.state === "queued" || record?.state === "building") {
    const stage = record.progress?.stage;
    return stage === "compiling" || stage === "switching" ? stage : "queued";
  }
  return "applied";
}


export const inFlight = (item: CodeActivityItem) =>
  ["queued", "compiling", "switching", "deploying"].includes(activityStatus(item));


export function waitingBehind(item: CodeActivityItem): string {
  const progress = item.apply?.progress;
  const ahead = progress?.ahead ?? [];
  if (progress?.stage !== "waiting" || ahead.length === 0) return "";
  const total = Math.max(progress.ahead_total ?? 0, ahead.length);
  return total > 1
    ? activityText.behindMany(ahead[0].title, total - 1)
    : activityText.behind(ahead[0].title);
}


export const canUndoApply = (item: CodeActivityItem) =>
  item.type === "apply" && item.apply?.state === "applied" && item.changed_total > 0;






export function itemCommit(item: CodeActivityItem): string | null {
  if (item.apply)
    return item.apply.state === "applied" ? (item.apply.candidate_commit ?? null) : null;
  return item.publish?.merge_commit ?? null;
}


export type DiffTarget = { spaceId: string; kind: CodeResourceKind; code: string };


const DIFFABLE = new Set<string>([
  "dataset",
  "model",
  "chart",
  "dashboard",
  "dataapp",
  "graphic",
  "perspective",
  "table",
  "workflow",
  "script",
] satisfies CodeResourceKind[]);





export function diffTargets(
  spaceId: string,
  item: CodeActivityItem,
  target: DiffTarget | null,
): (DiffTarget & { name: string })[] {
  if (target) return [{ ...target, name: "" }];
  return item.changes
    .filter((change) => DIFFABLE.has(change.kind))
    .map((change) => ({
      spaceId,
      kind: change.kind as CodeResourceKind,
      code: change.code,
      name: change.name || change.code,
    }));
}

export function activitySummary(
  item: CodeActivityItem,
  max = 3,
): { names: string[]; more: number } {
  const names = item.changes.slice(0, max).map((change) => change.name || change.code);
  return { names, more: Math.max(0, item.changed_total - names.length) };
}

export function useActivity(spaceId: string, filter: ActivityFilter, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["code", "activity", spaceId, filter?.kind ?? "", filter?.code ?? ""],
    queryFn: ({ pageParam, signal }) =>
      api.get<CodeActivityItem[]>(activityPath(spaceId, filter, pageParam), signal),
    initialPageParam: "",
    getNextPageParam: nextBefore,
    enabled: enabled && !!spaceId,

    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.some(inFlight)) ? 3000 : false,
    retry: false,
  });
}

export const activityText = {
  title: () => translate("host:m_f98dfe0b4d54"),
  empty: () => translate("host:m_c9344ddd3cf1"),
  emptyFor: () => translate("host:m_0e96a5ec964f"),
  undoApply: () => translate("host:m_62b33b99e66c"),
  undoApplyTitle: () => translate("host:m_a934230f5890"),
  undoApplyBody: () => translate("host:m_41bc89441e1f"),
  applied: () => translate("host:m_8d544e154955"),
  notApplied: () => translate("host:m_1b0537249b74"),
  queued: () => translate("host:m_d6f766f2adf5"),
  compiling: () => translate("host:m_520c9f41f86d"),
  switching: () => translate("host:m_038ccc73e225"),
  behind: (v0: string) => translate("host:m_93292b3199d1", { v0 }),
  behindMany: (v0: string, v1: number) => translate("host:m_1928cc23bae7", { v0, v1 }),
  typeApply: () => translate("host:m_5d0bf2236acd"),
  typePublish: () => translate("host:m_b61f333b91b2"),
  emptyResource: () => translate("host:m_dde06ca38e05"),
  showChanges: () => translate("host:m_1482a5ceb821"),
  hideChanges: () => translate("host:m_02cdbadb0ede"),
  restoreVersion: () => translate("host:m_a4c23075adc6"),
  created: () => translate("host:m_50ef2f4cf6a4"),
  deleted: () => translate("host:m_2f9daa828907"),
};
