"use client";

import { useMutation, useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type { ComponentApplied, ComponentApply, ComponentPreview } from "@/lib/assistant.gen";

const BASE = "/assistant/components";


export const useComponentPreview = (ref: ComponentApply | null, enabled: boolean) =>
  useQuery({
    queryKey: [
      "assistant",
      "components",
      "preview",
      ref?.session_id,
      ref?.message_id,
      ref?.call_id,
    ],
    queryFn: () => api.post<ComponentPreview>(`${BASE}/preview`, ref),
    enabled: enabled && ref !== null,
    staleTime: Infinity,
  });


export const useApplyComponent = () =>
  useMutation({
    mutationFn: (payload: ComponentApply) => api.post<ComponentApplied>(`${BASE}/apply`, payload),
  });
