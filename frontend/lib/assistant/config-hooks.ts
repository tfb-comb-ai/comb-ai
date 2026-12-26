"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, fetchWithAuth } from "@/lib/api";
import type {
  CapabilityOut,
  ConfigAuditOut,
  MenuItem,
  ModelSettingOut,
  PromptBuiltin,
  PromptPreview,
  PromptSave,
  PromptState,
  SkillDetail,
  SkillSummary,
  SkillVersionDetail,
  SkillVersionOut,
  TenantSettings,
  TenantSettingsPatch,
} from "@/lib/assistant.gen";

const CONFIG = "/assistant/config";
const key = (...parts: string[]) => ["assistant", "config", ...parts] as const;


export const useTenantPrompt = () =>
  useQuery({
    queryKey: key("prompt", "tenant"),
    queryFn: ({ signal }) => api.get<PromptState>(`${CONFIG}/prompts/tenant`, signal),
  });

export const usePromptVersions = () =>
  useQuery({
    queryKey: key("prompt", "tenant", "versions"),
    queryFn: ({ signal }) => api.get<PromptState[]>(`${CONFIG}/prompts/tenant/versions`, signal),
  });

export const usePromptBuiltin = () =>
  useQuery({
    queryKey: key("prompt", "builtin"),
    queryFn: ({ signal }) => api.get<PromptBuiltin>(`${CONFIG}/prompts/builtin`, signal),
    staleTime: Infinity,
  });

export const usePromptPreview = (enabled: boolean, locale: string) =>
  useQuery({
    queryKey: key("prompt", "preview", locale),
    enabled,
    queryFn: ({ signal }) =>
      api.get<PromptPreview>(
        `${CONFIG}/prompts/preview?locale=${encodeURIComponent(locale)}`,
        signal,
      ),
    staleTime: 0,
  });


function useInvalidatePrompts() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: key("prompt") });
}

export function useSaveTenantPrompt() {
  const invalidate = useInvalidatePrompts();
  return useMutation({
    mutationFn: (payload: PromptSave) => api.put<PromptState>(`${CONFIG}/prompts/tenant`, payload),
    onSuccess: invalidate,
  });
}

export function useRollbackTenantPrompt() {
  const invalidate = useInvalidatePrompts();
  return useMutation({
    mutationFn: (payload: { version: number; note: string }) =>
      api.post<PromptState>(`${CONFIG}/prompts/tenant/rollback`, payload),
    onSuccess: invalidate,
  });
}


export const useCapabilities = () =>
  useQuery({
    queryKey: key("capabilities"),
    queryFn: ({ signal }) => api.get<CapabilityOut[]>(`${CONFIG}/capabilities`, signal),
  });

export function usePutCapability() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ toolKey, enabled }: { toolKey: string; enabled: boolean }) =>
      api.put<CapabilityOut>(`${CONFIG}/capabilities/tool/${toolKey}`, { enabled }),
    onSuccess: () => client.invalidateQueries({ queryKey: key("capabilities") }),
  });
}

export const useTenantSettings = () =>
  useQuery({
    queryKey: key("settings"),
    queryFn: ({ signal }) => api.get<TenantSettings>(`${CONFIG}/settings`, signal),
  });

export function usePutTenantSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: TenantSettingsPatch) =>
      api.put<TenantSettings>(`${CONFIG}/settings`, patch),
    onSuccess: (saved) => {
      client.setQueryData(key("settings"), saved);

      void client.invalidateQueries({ queryKey: ["assistant", "options"] });
    },
  });
}

export const useConfigAudit = () =>
  useQuery({
    queryKey: key("audit"),
    queryFn: ({ signal }) => api.get<ConfigAuditOut[]>(`${CONFIG}/audit?limit=50`, signal),
  });


export type SkillScope = "tenant" | "user";
export type SkillKind = MenuItem["kind"];

export const useSkills = (scope: SkillScope, enabled = true) =>
  useQuery({
    queryKey: key("skills", scope),
    enabled,
    queryFn: ({ signal }) => api.get<SkillSummary[]>(`${CONFIG}/skills?scope=${scope}`, signal),
  });


export const useSkillMenu = (enabled = true) =>
  useQuery({
    queryKey: key("skills", "menu"),
    enabled,
    queryFn: ({ signal }) => api.get<MenuItem[]>(`${CONFIG}/skills/menu`, signal),
    staleTime: 60_000,
  });

export const useSkill = (id: string | null) =>
  useQuery({
    queryKey: key("skill", id ?? ""),
    enabled: !!id,
    queryFn: ({ signal }) => api.get<SkillDetail>(`${CONFIG}/skills/${id}`, signal),
    staleTime: 0,
  });

export const useSkillVersions = (id: string | null) =>
  useQuery({
    queryKey: key("skill", id ?? "", "versions"),
    enabled: !!id,
    queryFn: ({ signal }) => api.get<SkillVersionOut[]>(`${CONFIG}/skills/${id}/versions`, signal),
    staleTime: 0,
  });

export function useSkillVersion(id: string | null, version: number | null) {
  return useQuery({
    queryKey: key("skill", id ?? "", "version", String(version)),
    enabled: !!id && version !== null,
    queryFn: ({ signal }) =>
      api.get<SkillVersionDetail>(`${CONFIG}/skills/${id}/versions/${version}`, signal),
  });
}


function useInvalidateSkills() {
  const client = useQueryClient();
  return () =>
    client
      .invalidateQueries({ queryKey: key("skills") })
      .then(() => client.invalidateQueries({ queryKey: key("skill") }));
}

export function useCreateSkill() {
  const invalidate = useInvalidateSkills();
  return useMutation({
    mutationFn: (payload: {
      scope: SkillScope;
      markdown: string;
      note: string;
      kind?: SkillKind;
    }) => api.post<SkillSummary>(`${CONFIG}/skills`, payload),
    onSuccess: invalidate,
  });
}

export function useUpdateSkill() {
  const invalidate = useInvalidateSkills();
  return useMutation({
    mutationFn: ({ id, markdown, note }: { id: string; markdown: string; note: string }) =>
      api.put<SkillSummary>(`${CONFIG}/skills/${id}`, { markdown, note }),
    onSuccess: invalidate,
  });
}

export function useEnableSkill() {
  const invalidate = useInvalidateSkills();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.request<SkillSummary>(`${CONFIG}/skills/${id}`, { method: "PATCH", body: { enabled } }),
    onSuccess: invalidate,
  });
}

export function useRollbackSkill() {
  const invalidate = useInvalidateSkills();
  return useMutation({
    mutationFn: ({ id, version, note }: { id: string; version: number; note: string }) =>
      api.post<SkillSummary>(`${CONFIG}/skills/${id}/rollback`, { version, note }),
    onSuccess: invalidate,
  });
}

export function useDeleteSkill() {
  const invalidate = useInvalidateSkills();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`${CONFIG}/skills/${id}`),
    onSuccess: invalidate,
  });
}


export async function fetchSkillExport(id: string): Promise<string> {
  const response = await fetchWithAuth(`/api/v1${CONFIG}/skills/${id}/export`);
  return response.text();
}


export const useModelSettings = () =>
  useQuery({
    queryKey: key("model-settings"),
    queryFn: ({ signal }) => api.get<ModelSettingOut[]>(`${CONFIG}/model-settings`, signal),
    staleTime: 0,
  });

export function usePutModelSetting() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ modelId, instructions }: { modelId: string; instructions: string }) =>
      api.put<ModelSettingOut>(`${CONFIG}/model-settings/${modelId}`, { instructions }),
    onSuccess: () => client.invalidateQueries({ queryKey: key("model-settings") }),
  });
}
