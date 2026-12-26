"use client";

import { useMutation, useQuery } from "@tanstack/react-query";

import { api } from "./api";
import { codeApi } from "./code-repo";
import type {
  CodeConflictItem,
  CodeStaleResource,
  CodeStaleness,
  CodeSyncResult,
} from "./contracts.gen";







export function staleSummary(
  stale: CodeStaleResource[] | undefined,
  max = 2,
): { names: string[]; more: number; who: string | null } {
  const items = stale ?? [];
  const latest = [...items].sort((a, b) => Date.parse(b.changed_at) - Date.parse(a.changed_at))[0];
  const names = items.slice(0, max).map((item) => item.name || item.code);
  return {
    names,
    more: Math.max(0, items.length - names.length),
    who: latest ? latest.changed_by_name || latest.changed_by : null,
  };
}


export function groupConflicts(
  items: CodeConflictItem[],
): { resource: { kind: string; code: string; name: string }; items: CodeConflictItem[] }[] {
  const groups = new Map<
    string,
    { resource: { kind: string; code: string; name: string }; items: CodeConflictItem[] }
  >();
  for (const item of items) {
    const id = `${item.kind}:${item.code}`;
    const group = groups.get(id) ?? {
      resource: { kind: item.kind, code: item.code, name: item.name },
      items: [],
    };
    group.items.push(item);
    groups.set(id, group);
  }
  return [...groups.values()];
}


export const canApply = (
  items: CodeConflictItem[],
  choices: Record<string, "mine" | "latest">,
): boolean => items.every((item) => choices[item.key] !== undefined);


export function useStaleness(spaceId: string, changeId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["code", "staleness", spaceId, changeId],
    queryFn: ({ signal }) =>
      api.get<CodeStaleness>(
        codeApi(spaceId, `/changes/${encodeURIComponent(changeId ?? "")}/staleness`),
        signal,
      ),
    enabled: enabled && !!spaceId && !!changeId,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}


export function useSync(spaceId: string) {
  return useMutation({
    mutationFn: ({
      changeId,
      choices,
      main,
    }: {
      changeId: string;
      choices?: Record<string, "mine" | "latest">;
      main?: string;
    }) =>
      api.post<CodeSyncResult>(codeApi(spaceId, `/changes/${encodeURIComponent(changeId)}/sync`), {
        choices: choices ?? {},
        main: main ?? null,
      }),
  });
}
