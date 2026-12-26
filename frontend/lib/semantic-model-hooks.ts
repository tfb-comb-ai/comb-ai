"use client";
import { useQuery } from "@tanstack/react-query";
import { useSpace } from "@/components/space-provider";
import { ApiError, api } from "./api";
import { inSpace } from "./space-scope";
import type {
  SemanticModelNoteRecord,
  SemanticModelPublication,
  SemanticModelRecord,
} from "./contracts.gen";
export function useSemanticModels() {
  const current = useSpace().current?.id;
  return useQuery({
    queryKey: ["semantic-models"],
    queryFn: () => api.get<SemanticModelRecord[]>("/semantic-models"),
    select: (list) => list.filter((m) => inSpace(m.draft.space_id, current)),
  });
}

export function useSemanticPublications(id: string) {
  return useQuery({
    queryKey: ["semantic-publications", id],
    queryFn: () =>
      api.get<SemanticModelPublication[]>(
        `/semantic-models/${encodeURIComponent(id)}/publications`,
      ),
    enabled: !!id,
  });
}
export const modelNotesPath = (id: string) => `/semantic-models/${encodeURIComponent(id)}/notes`;




export function useModelNotes(id: string) {
  return useQuery({
    queryKey: ["semantic-model-notes", id],
    queryFn: ({ signal }) => api.get<SemanticModelNoteRecord[]>(modelNotesPath(id), signal),
    enabled: !!id,
    refetchInterval: (query) => (query.state.error ? false : 5000),
  });
}
export const notesUnavailable = (error: unknown) =>
  error instanceof ApiError && error.status === 404;
