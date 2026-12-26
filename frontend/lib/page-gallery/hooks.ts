"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type { PageGallery, PageTemplateCreate, PageTemplateOut } from "@/lib/assistant.gen";

const BASE = "/assistant/page-library";
const MINE_KEY = ["assistant", "page-library", "templates"];


export const usePageGallery = (enabled = true) =>
  useQuery({
    queryKey: ["assistant", "page-library", "gallery"],
    queryFn: () => api.get<PageGallery>(`${BASE}/gallery`),
    staleTime: Infinity,
    enabled,
  });


export const useMyTemplates = () =>
  useQuery({
    queryKey: MINE_KEY,
    queryFn: () => api.get<PageTemplateOut[]>(`${BASE}/templates`),
    staleTime: 60_000,
    retry: false,
  });


export function useSaveTemplate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PageTemplateCreate) => api.post<PageTemplateOut>(`${BASE}/templates`, body),
    onSuccess: () => client.invalidateQueries({ queryKey: MINE_KEY }),
  });
}

export function useDeleteTemplate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`${BASE}/templates/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: MINE_KEY }),
  });
}
