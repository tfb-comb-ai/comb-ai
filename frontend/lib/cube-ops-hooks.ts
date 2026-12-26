"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";
import type {
  CubeInspectRequest,
  CubeInspectResult,
  CubeInstanceStatus,
  CubeUsage,
  EngineLogPage,
  LogRetentionOut,
  LogRetentionSave,
  QueryLogPage,
} from "./contracts.gen";

export const useCubeInstances = () =>
  useQuery({
    queryKey: ["cube-instances"],
    queryFn: ({ signal }) => api.get<CubeInstanceStatus[]>("/admin/cube/instances", signal),
    refetchOnWindowFocus: false,
  });

export const useCubeUsage = (days: 1 | 7 | 30) =>
  useQuery({
    queryKey: ["cube-usage", days],
    queryFn: ({ signal }) => api.get<CubeUsage>(`/admin/cube/usage?days=${days}`, signal),
  });

export const useQueryLog = (status: string, beforeId: number | null) =>
  useQuery({
    queryKey: ["cube-query-log", status, beforeId],
    queryFn: ({ signal }) =>
      api.get<QueryLogPage>(
        `/admin/cube/query-log?limit=50${status ? `&status=${status}` : ""}${beforeId ? `&before_id=${beforeId}` : ""}`,
        signal,
      ),
  });

export const useEngineLog = (level: string, beforeId: number | null) =>
  useQuery({
    queryKey: ["cube-engine-log", level, beforeId],
    queryFn: ({ signal }) =>
      api.get<EngineLogPage>(
        `/admin/cube/engine-log?limit=50${level ? `&level=${level}` : ""}${beforeId ? `&before_id=${beforeId}` : ""}`,
        signal,
      ),
  });

export const useLogRetention = () =>
  useQuery({
    queryKey: ["log-retention"],
    queryFn: ({ signal }) => api.get<LogRetentionOut>("/admin/log-retention", signal),
  });

export function useSaveLogRetention() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: LogRetentionSave) =>
      api.put<LogRetentionOut>("/admin/log-retention", payload),
    onSuccess: (saved) => client.setQueryData(["log-retention"], saved),
  });
}

export const useCubeInspect = () =>
  useMutation({
    mutationFn: (payload: CubeInspectRequest) =>
      api.post<CubeInspectResult>("/admin/cube/inspect", payload),
  });
