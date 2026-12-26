"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { api } from "./api";
import type {
  AiContentGuardEvents,
  AiContentGuardSave,
  AiContentGuardTestItem,
  AiGatewaySettings,
  AiGatewaySettingsSave,
  AiModelOut,
  AiModelSave,
  AiModelTestOut,
  AiProviderOut,
  AiProviderSave,
  AiProviderDiscovery,
  AiProviderPreset,
  AiTenantPolicyOut,
  AiTenantPolicySave,
  McpToolInfo,
} from "./contracts.gen";

const PROVIDERS = ["ai-providers"] as const;
const SETTINGS = ["ai-settings"] as const;
const TENANTS = ["ai-tenants"] as const;
const MCP_TOOLS = ["mcp-tools"] as const;

export const useAiProviderPresets = () =>
  useQuery({
    queryKey: ["ai-provider-presets"],
    queryFn: ({ signal }) => api.get<AiProviderPreset[]>("/admin/ai-providers/presets", signal),
    staleTime: 3_600_000,
  });

export const useAiProviderDiscovery = (providerId: number, enabled = true) =>
  useQuery({
    queryKey: ["ai-discovery", providerId],
    queryFn: ({ signal }) =>
      api.get<AiProviderDiscovery>(`/admin/ai-providers/${providerId}/discovery`, signal),
    staleTime: 60_000,
    enabled,
    refetchInterval: 300_000,
    retry: false,
  });

export function useSyncAiProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (providerId: number) =>
      api.post<AiProviderDiscovery>(`/admin/ai-providers/${providerId}/sync`, {}),
    onSuccess: (data, providerId) => {
      client.setQueryData(["ai-discovery", providerId], data);
      return refresh(client);
    },
  });
}


export const useAiProviders = () =>
  useQuery({
    queryKey: PROVIDERS,
    queryFn: ({ signal }) => api.get<AiProviderOut[]>("/admin/ai-providers", signal),
    staleTime: 0,
  });

export const useAiSettings = () =>
  useQuery({
    queryKey: SETTINGS,
    queryFn: ({ signal }) => api.get<AiGatewaySettings>("/admin/ai-settings", signal),
    staleTime: 0,
  });


const refresh = (client: QueryClient) =>
  Promise.all([
    client.invalidateQueries({ queryKey: PROVIDERS }),
    client.invalidateQueries({ queryKey: SETTINGS }),
    client.invalidateQueries({ queryKey: MCP_TOOLS }),
    client.invalidateQueries({ queryKey: ["assistant", "options"] }),
  ]);


export const useMcpTools = () =>
  useQuery({
    queryKey: MCP_TOOLS,
    queryFn: ({ signal }) => api.get<McpToolInfo[]>("/admin/mcp-tools", signal),
    staleTime: 0,
  });

export function useSaveAiProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: number | null; payload: AiProviderSave }) =>
      id === null
        ? api.post<AiProviderOut>("/admin/ai-providers", payload)
        : api.put<AiProviderOut>(`/admin/ai-providers/${id}`, payload),
    onSuccess: async (_, { id }) => {
      if (id !== null) await client.resetQueries({ queryKey: ["ai-discovery", id] });
      return refresh(client);
    },
  });
}

export function useDeleteAiProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete<void>(`/admin/ai-providers/${id}`),
    onSuccess: () => refresh(client),
  });
}

export function useSaveAiModel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      providerId,
      modelId,
      payload,
    }: {
      providerId: number;
      modelId: number | null;
      payload: AiModelSave;
    }) =>
      modelId === null
        ? api.post<AiModelOut>(`/admin/ai-providers/${providerId}/models`, payload)
        : api.put<AiModelOut>(`/admin/ai-models/${modelId}`, payload),
    onSuccess: () => refresh(client),
  });
}

export function useDeleteAiModel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete<void>(`/admin/ai-models/${id}`),
    onSuccess: () => refresh(client),
  });
}

export function useTestAiModel() {
  return useMutation({
    mutationFn: (id: number) => api.post<AiModelTestOut>(`/admin/ai-models/${id}/test`, {}),
  });
}



export const useContentGuardEvents = (action: string, offset: number, limit = 50) =>
  useQuery({
    queryKey: ["ai", "content-guard-events", action, offset, limit],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
      if (action) params.set("action", action);
      return api.get<AiContentGuardEvents>(`/admin/ai-content-guard/events?${params}`, signal);
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

export function useTestContentGuard() {
  return useMutation({
    mutationFn: (payload: AiContentGuardSave) =>
      api.post<AiContentGuardTestItem[]>("/admin/ai-settings/content-guard/test", payload),
  });
}

export function useSaveAiSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: AiGatewaySettingsSave) =>
      api.put<AiGatewaySettings>("/admin/ai-settings", payload),
    onSuccess: () => refresh(client),
  });
}


export const useAiTenants = () =>
  useQuery({
    queryKey: TENANTS,
    queryFn: ({ signal }) => api.get<AiTenantPolicyOut[]>("/admin/ai-tenants", signal),
    staleTime: 0,
  });

export function useSaveAiTenant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ tenantId, payload }: { tenantId: string; payload: AiTenantPolicySave }) =>
      api.put<AiTenantPolicyOut>(`/admin/ai-tenants/${encodeURIComponent(tenantId)}`, payload),
    onSuccess: () => client.invalidateQueries({ queryKey: TENANTS }),
  });
}

export function useDeleteAiTenant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (tenantId: string) =>
      api.delete<void>(`/admin/ai-tenants/${encodeURIComponent(tenantId)}`),
    onSuccess: () => client.invalidateQueries({ queryKey: TENANTS }),
  });
}
