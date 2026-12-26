"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { api, fetchWithAuth } from "@/lib/api";
import { hasRunning } from "@/lib/assistant/evals";
import { feedbackParams, type FeedbackFilters } from "@/lib/assistant/feedback";
import type {
  AccessLogOut,
  AdminFeedbackRow,
  AdminSessionDetail,
  AdminSessionOut,
  DatabaseMigrateOut,
  DatabaseStatus,
  DatabaseTestOut,
  EvalCaseOut,
  EvalCaseSave,
  EvalRunOut,
  MemberMemorySummary,
  MemoryList,
  MemoryOut,
  ToolStat,
} from "@/lib/assistant.gen";
import type { AiUsageReport } from "@/lib/contracts.gen";

const ADMIN = "/assistant/admin";
const key = (...parts: unknown[]) => ["assistant", "admin", ...parts] as const;

export type ReviewFilters = { userId: string; q: string; since: string; until: string };


const startOf = (day: string, plusDays = 0) => {
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() + plusDays);
  return date.toISOString();
};


export const useAdminFeedback = (filters: FeedbackFilters) => {
  const params = feedbackParams(filters);
  return useQuery({
    queryKey: key("feedback", params),
    queryFn: ({ signal }) => api.get<AdminFeedbackRow[]>(`${ADMIN}/feedback?${params}`, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
};


const casesKey = key("eval-cases");
const runsKey = key("eval-runs");

export const useEvalCases = () =>
  useQuery({
    queryKey: casesKey,
    queryFn: ({ signal }) => api.get<EvalCaseOut[]>(`${ADMIN}/eval-cases`, signal),
    staleTime: 0,
  });

export function useSaveEvalCase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string | null; payload: EvalCaseSave }) =>
      id === null
        ? api.post<EvalCaseOut>(`${ADMIN}/eval-cases`, payload)
        : api.put<EvalCaseOut>(`${ADMIN}/eval-cases/${id}`, payload),
    onSuccess: () => client.invalidateQueries({ queryKey: casesKey }),
  });
}

export function useDeleteEvalCase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`${ADMIN}/eval-cases/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: casesKey }),
  });
}


export function useRecomputeEvalCase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<EvalCaseOut>(`${ADMIN}/eval-cases/${id}/recompute`),
    onSuccess: () => client.invalidateQueries({ queryKey: casesKey }),
  });
}


export function useDraftEvalCase() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) =>
      api.post<EvalCaseOut>(`${ADMIN}/feedback/${messageId}/eval-case`),
    onSuccess: () => client.invalidateQueries({ queryKey: casesKey }),
  });
}





export function useEvalRuns() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: runsKey,
    queryFn: ({ signal }) => api.get<EvalRunOut[]>(`${ADMIN}/eval-runs?limit=20`, signal),
    refetchInterval: (q) => (hasRunning(q.state.data) ? 3000 : false),
    staleTime: 0,
  });
  const running = hasRunning(query.data);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !running) void client.invalidateQueries({ queryKey: casesKey });
    was.current = running;
  }, [running, client]);
  return query;
}

export function useStartEvalRun() {
  const client = useQueryClient();
  return useMutation({

    mutationFn: (memory: boolean = true) => api.post<EvalRunOut>(`${ADMIN}/eval-runs`, { memory }),

    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: runsKey }),
        client.invalidateQueries({ queryKey: casesKey }),
      ]),
  });
}

export function useAdminSessions(filters: ReviewFilters) {
  const params = new URLSearchParams({ limit: "100" });
  if (filters.userId.trim()) params.set("user_id", filters.userId.trim());
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.since) params.set("since", startOf(filters.since));
  if (filters.until) params.set("until", startOf(filters.until, 1));
  return useQuery({
    queryKey: key("sessions", params.toString()),
    queryFn: ({ signal }) => api.get<AdminSessionOut[]>(`${ADMIN}/sessions?${params}`, signal),
    placeholderData: keepPreviousData,

    staleTime: 0,
  });
}








export function useAdminSession(id: string | null, head: string | undefined, openKey: string) {
  return useQuery({
    queryKey: key("session", id ?? "", head ?? "", openKey),
    enabled: !!id,


    queryFn: () =>
      api.get<AdminSessionDetail>(`${ADMIN}/sessions/${id}${head ? `?head=${head}` : ""}`),
    staleTime: Infinity,
    gcTime: 30_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

export const useAccessLog = (enabled: boolean) =>
  useQuery({
    queryKey: key("access-log"),
    enabled,
    queryFn: ({ signal }) => api.get<AccessLogOut[]>(`${ADMIN}/access-log?limit=100`, signal),
    staleTime: 0,
  });


export async function fetchAdminExport(sessionId: string): Promise<string> {
  const response = await fetchWithAuth(`/api/v1${ADMIN}/sessions/${sessionId}/export`);
  return response.text();
}

export type UsageGroup = "user" | "day" | "model" | "tenant";

export const useAdminUsage = (group: UsageGroup, since: string, until: string) =>
  useQuery({
    queryKey: key("usage", group, since, until),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ group_by: group });
      if (since) params.set("from", since);
      if (until) params.set("to", until);
      return api.get<AiUsageReport>(`/admin/ai-usage?${params}`, signal);
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
  });


const DB = "/assistant/admin/database";


export const useDatabaseStatus = () =>
  useQuery({
    queryKey: ["assistant", "database"],
    queryFn: ({ signal }) => api.get<DatabaseStatus>(DB, signal),
    staleTime: 0,
    retry: false,
  });

export function useTestDatabase() {
  return useMutation({
    mutationFn: (url: string) => api.post<DatabaseTestOut>(`${DB}/test`, { url }),
  });
}


function useAfterSwitch() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ["assistant"] });
}

export function useMigrateDatabase() {
  const done = useAfterSwitch();
  return useMutation({
    mutationFn: (body: { url: string; overwrite: boolean }) =>
      api.post<DatabaseMigrateOut>(`${DB}/migrate`, body),
    onSuccess: done,
  });
}

export function useResetDatabase() {
  const done = useAfterSwitch();
  return useMutation({
    mutationFn: (overwrite: boolean) => api.post<DatabaseMigrateOut>(`${DB}/reset`, { overwrite }),
    onSuccess: done,
  });
}


export const useToolStats = (days = 30) =>
  useQuery({
    queryKey: key("tool-stats", days),
    queryFn: ({ signal }) => api.get<ToolStat[]>(`${ADMIN}/tool-stats?days=${days}`, signal),
  });


export const useMemberMemories = () =>
  useQuery({
    queryKey: key("memories"),
    queryFn: ({ signal }) => api.get<MemberMemorySummary[]>(`${ADMIN}/memories`, signal),
    staleTime: 0,
  });



export function useMemberMemory(owner: string | null, openKey: string) {
  return useQuery({
    queryKey: key("memory", owner ?? "", openKey),
    enabled: !!owner,
    queryFn: () => api.get<MemoryList>(`${ADMIN}/memories/${encodeURIComponent(owner!)}`),
    staleTime: Infinity,
    gcTime: 30_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}


export function useEditMemberMemory(owner: string, openKey: string) {
  const client = useQueryClient();
  const base = `${ADMIN}/memories/${encodeURIComponent(owner)}`;
  const replace = (saved: MemoryOut | null, removed?: string) =>
    client.setQueryData<MemoryList>(key("memory", owner, openKey), (list) => {
      if (!list) return list;
      if (removed) return { ...list, work: list.work.filter((w) => w.id !== removed) };
      if (!saved) return list;
      if (saved.kind === "general") return { ...list, general: saved };
      return { ...list, work: list.work.map((w) => (w.id === saved.id ? saved : w)) };
    });
  return useMutation({
    mutationFn: async (
      edit:
        | { kind: "general"; body: string }
        | { kind: "work"; note: MemoryOut; body: string }
        | { kind: "enabled"; note: MemoryOut; enabled: boolean }
        | { kind: "delete"; note: MemoryOut },
    ): Promise<{ saved: MemoryOut | null; removed?: string }> => {
      if (edit.kind === "general")
        return { saved: await api.put<MemoryOut>(`${base}/general`, { body: edit.body }) };
      if (edit.kind === "enabled")
        return {
          saved: await api.put<MemoryOut>(`${base}/${edit.note.id}/enabled`, {
            enabled: edit.enabled,
          }),
        };
      if (edit.kind === "delete") {
        await api.delete(`${base}/${edit.note.id}`);
        return { saved: null, removed: edit.note.id };
      }
      const { title, description, bindings } = edit.note;
      return {
        saved: await api.put<MemoryOut>(`${base}/${edit.note.id}`, {
          title,
          description,
          body: edit.body,
          bindings,
        }),
      };
    },
    onSuccess: ({ saved, removed }) => {
      replace(saved, removed);
      void client.invalidateQueries({ queryKey: key("memories") });
    },
  });
}
