"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type {
  GeneralSave,
  MemoryApplied,
  MemoryApply,
  MemoryList,
  MemoryOut,
  MemoryVersionOut,
  WorkSave,
} from "@/lib/assistant.gen";

const BASE = "/assistant/memories";
export const memoryKey = (...parts: string[]) => ["assistant", "memories", ...parts] as const;

export const useMemories = (enabled = true) =>
  useQuery({
    queryKey: memoryKey(),
    enabled,
    queryFn: ({ signal }) => api.get<MemoryList>(BASE, signal),
  });

export const useMemoryVersions = (id: string | null) =>
  useQuery({
    queryKey: memoryKey(id ?? "", "versions"),
    enabled: !!id,
    queryFn: ({ signal }) => api.get<MemoryVersionOut[]>(`${BASE}/${id}/versions`, signal),
  });


function useInvalidate() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: memoryKey() });
}

export function useSaveGeneral() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (payload: GeneralSave) => api.put<MemoryOut>(`${BASE}/general`, payload),
    onSuccess: invalidate,
  });
}

export function useSaveWork() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string | null; payload: WorkSave }) =>
      id ? api.put<MemoryOut>(`${BASE}/${id}`, payload) : api.post<MemoryOut>(BASE, payload),
    onSuccess: invalidate,
  });
}

export function useEnableMemory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.put<MemoryOut>(`${BASE}/${id}/enabled`, { enabled }),
    onSuccess: invalidate,
  });
}

export function useDeleteMemory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => api.delete(`${BASE}/${id}`),
    onSuccess: invalidate,
  });
}

export function useRollbackMemory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      api.post<MemoryOut>(`${BASE}/${id}/rollback`, { version }),
    onSuccess: invalidate,
  });
}


export function useApplyMemory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (payload: MemoryApply) => api.post<MemoryApplied>(`${BASE}/apply`, payload),
    onSuccess: invalidate,
  });
}


export function useDismissMemoryNotice() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: () => api.post(`${BASE}/notice/dismiss`),
    onSuccess: invalidate,
  });
}
