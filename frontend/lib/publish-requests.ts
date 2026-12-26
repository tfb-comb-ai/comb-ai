"use client";

import { useMutation, useQuery } from "@tanstack/react-query";

import { api } from "./api";
import { codeApi } from "./code-repo";
import type {
  CodeDraft,
  CodePreflight,
  CodePublishOutcome,
  CodePublishRequestItem,
  CodePublishResult,
} from "./contracts.gen";






const DAY = 24 * 60 * 60 * 1000;





export function unseenResults(
  results: CodePublishOutcome[],
  seenAt: string | null,
  now: number = Date.now(),
): CodePublishOutcome[] {
  const parsed = seenAt ? Date.parse(seenAt) : NaN;
  const floor = Number.isFinite(parsed) ? parsed : now - DAY;
  return results
    .filter((result) => Date.parse(result.merged_at) > floor)
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));
}


const seenKey = (spaceId: string) => `shuzi.publish-results-seen.${spaceId}`;

export function readSeenAt(spaceId: string): string | null {
  try {
    return localStorage.getItem(seenKey(spaceId));
  } catch {
    return null;
  }
}

export function writeSeenAt(spaceId: string, iso: string): void {
  try {
    localStorage.setItem(seenKey(spaceId), iso);
  } catch {

  }
}


export function useWithdraw(spaceId: string) {
  return useMutation({
    mutationFn: (changeId: string) =>
      api.post<CodeDraft>(codeApi(spaceId, `/changes/${encodeURIComponent(changeId)}/withdraw`)),
  });
}


export function usePublishResults(spaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["code", "publish-results", spaceId],
    queryFn: ({ signal }) =>
      api.get<CodePublishOutcome[]>(codeApi(spaceId, "/publish-results"), signal),
    enabled: enabled && !!spaceId,
    refetchInterval: 60_000,
    retry: false,
  });
}




export function useApprove(spaceId: string) {
  return useMutation({
    mutationFn: ({ changeId, comment }: { changeId: string; comment?: string }) =>
      api.post<CodePublishResult>(
        codeApi(spaceId, `/changes/${encodeURIComponent(changeId)}/approve`),
        { comment: comment ?? "" },
      ),
  });
}


export function useReturn(spaceId: string) {
  return useMutation({
    mutationFn: ({ changeId, comment }: { changeId: string; comment: string }) =>
      api.post<CodeDraft>(codeApi(spaceId, `/changes/${encodeURIComponent(changeId)}/return`), {
        comment,
      }),
  });
}







export function reviewState(
  item: CodePublishRequestItem,
  preflight: CodePreflight | undefined,
): { canApprove: boolean; reason: "stale_work" | "blocked" | null } {
  if (item.stale_work > 0) return { canApprove: false, reason: "stale_work" };
  if (preflight && preflight.blockers.length > 0) return { canApprove: false, reason: "blocked" };
  return { canApprove: true, reason: null };
}
