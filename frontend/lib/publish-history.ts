"use client";

import { useMutation } from "@tanstack/react-query";

import { api } from "./api";
import { codeApi } from "./code-repo";
import type { CodePublishRecord, CodeRestoreResult } from "./contracts.gen";






const hasAny = (permissions: readonly string[] | undefined, actions: readonly string[]) =>
  !!permissions?.some((permission) => actions.includes(permission));


export const canSeeHistory = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, ["code.view", "code.edit", "code.review", "code.admin"]);


export const canRestore = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, ["code.edit", "code.review", "code.admin"]);

export type RecordStatus = "live" | "deploying" | "waiting" | "failed";





export function recordStatus(record: CodePublishRecord): RecordStatus {
  if (record.live) return "live";
  const status = record.deployment?.status;
  if (status === "failed" || status === "cancelled") return "failed";
  if (status === "pending") return "waiting";
  return "deploying";
}


export function changeSummary(
  record: CodePublishRecord,
  max = 3,
): { names: string[]; more: number } {
  const names = record.changes.slice(0, max).map((change) => change.name || change.code);
  return { names, more: Math.max(0, record.changed_total - names.length) };
}


export function useRestore(spaceId: string) {
  return useMutation({
    mutationFn: (changeId: string) =>
      api.post<CodeRestoreResult>(
        codeApi(spaceId, `/publish-history/${encodeURIComponent(changeId)}/restore`),
      ),
  });
}
