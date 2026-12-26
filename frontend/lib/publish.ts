"use client";

import { useMutation, useQuery } from "@tanstack/react-query";

import { api } from "./api";
import { codeApi } from "./code-repo";
import type {
  CodeChangedResource,
  CodeFailureIssue,
  CodePreflight,
  CodePublication,
  CodePublishBlocker,
  CodePublishResult,
  CodeResourceRef,
} from "./contracts.gen";







export type PublishStage =
  | { kind: "live" }

  | { kind: "failed"; error: string; issues?: CodeFailureIssue[]; hidden?: boolean }
  | { kind: "waiting_approval" }
  | { kind: "queued" }
  | { kind: "running"; phase?: string };


export function stageOf(publication: CodePublication): PublishStage {
  if (publication.live) return { kind: "live" };
  if (!publication.merged) return { kind: "waiting_approval" };
  const deployment = publication.deployment;
  if (!deployment) return { kind: "queued" };
  if (deployment.status === "pending") return { kind: "waiting_approval" };
  if (deployment.status === "failed" || deployment.status === "cancelled")
    return {
      kind: "failed",
      error: deployment.error,
      issues: deployment.issues,
      ...(deployment.error_hidden ? { hidden: true } : {}),
    };
  if (deployment.status === "queued") return { kind: "queued" };
  return { kind: "running", phase: deployment.phase };
}


export const isSettled = (stage: PublishStage) => stage.kind === "live" || stage.kind === "failed";


export const blockerKinds = (
  blockers: CodePublishBlocker[] | undefined,
): CodePublishBlocker["kind"][] => [...new Set((blockers ?? []).map((blocker) => blocker.kind))];


const KIND_ORDER = ["chart", "dashboard", "dataapp", "graphic", "perspective", "model", "dataset"];


export function impactSummary(
  affected: CodeResourceRef[] | undefined,
): { total: number; byKind: [string, number][] } | null {
  if (!affected?.length) return null;
  const counts = new Map<string, number>();
  for (const item of affected) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  const rank = (kind: string) => {
    const index = KIND_ORDER.indexOf(kind);
    return index < 0 ? KIND_ORDER.length : index;
  };
  const byKind = [...counts].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
  return { total: affected.length, byKind };
}

const MAX_SHOWN = 8;


export function visibleChanges(changes: CodeChangedResource[] | undefined): {
  shown: CodeChangedResource[];
  hidden: number;
} {
  const all = changes ?? [];
  return { shown: all.slice(0, MAX_SHOWN), hidden: Math.max(0, all.length - MAX_SHOWN) };
}








export function confirmState(
  preflight: CodePreflight | undefined,
  fallback: "publish" | "request",
): { disabled: boolean; mode: "publish" | "request"; askAdmin: boolean } {
  if (!preflight) return { disabled: false, mode: fallback, askAdmin: false };
  const kinds = blockerKinds(preflight.blockers);
  const hard = kinds.some((kind) => kind !== "needs_admin");
  const askAdmin = !hard && kinds.includes("needs_admin");
  return {
    disabled: hard,
    mode: askAdmin || preflight.approval === "needed" ? "request" : "publish",
    askAdmin,
  };
}


export function usePreflight(spaceId: string, changeId: string) {
  return useQuery({
    queryKey: ["code", "preflight", spaceId, changeId],
    queryFn: ({ signal }) =>
      api.get<CodePreflight>(
        codeApi(spaceId, `/changes/${encodeURIComponent(changeId)}/preflight`),
        signal,
      ),
    enabled: !!spaceId && !!changeId,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function usePublish(spaceId: string, changeId: string) {
  return useMutation({
    mutationFn: ({ note, askAdmin }: { note: string; askAdmin?: boolean }) =>
      api.post<CodePublishResult>(
        codeApi(spaceId, `/changes/${encodeURIComponent(changeId)}/publish`),
        { note, ask_admin: !!askAdmin },
      ),
  });
}


export function usePublication(spaceId: string, changeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["code", "publication", spaceId, changeId],
    queryFn: ({ signal }) =>
      api.get<CodePublication>(
        codeApi(spaceId, `/changes/${encodeURIComponent(changeId)}/publication`),
        signal,
      ),
    enabled: enabled && !!spaceId && !!changeId,
    refetchInterval: (query) =>
      query.state.data && isSettled(stageOf(query.state.data)) ? false : 2_000,
  });
}
