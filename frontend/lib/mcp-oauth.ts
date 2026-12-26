




import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type {
  McpOAuthSettings,
  McpOAuthSettingsSave,
  OAuthClientOut,
  OAuthConsentInfo,
  OAuthConsentResult,
  OAuthDeviceInfo,
  OAuthGrantOut,
  OAuthPolicy,
  OAuthPolicySave,
} from "@/lib/contracts.gen";

const SETTINGS = ["mcp-oauth", "settings"];
const CLIENTS = ["mcp-oauth", "clients"];
const GRANTS = ["mcp-oauth", "grants"];
const POLICY = ["mcp-oauth", "policy"];

export const useMcpOAuthSettings = () =>
  useQuery({
    queryKey: SETTINGS,
    queryFn: ({ signal }) => api.get<McpOAuthSettings>("/admin/mcp-oauth/settings", signal),
  });

export function useSaveMcpOAuthSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: McpOAuthSettingsSave) =>
      api.put<McpOAuthSettings>("/admin/mcp-oauth/settings", payload),
    onSuccess: (saved) => client.setQueryData(SETTINGS, saved),
  });
}

export const useOAuthClients = () =>
  useQuery({
    queryKey: CLIENTS,
    queryFn: ({ signal }) => api.get<OAuthClientOut[]>("/admin/mcp-oauth/clients", signal),
  });

export function useOAuthClientActions() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: CLIENTS });
  return {
    block: useMutation({
      mutationFn: (body: { client_id: string; blocked: boolean }) =>
        api.post<void>("/admin/mcp-oauth/clients/block", body),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (clientId: string) =>
        api.post<void>("/admin/mcp-oauth/clients/delete", { client_id: clientId }),
      onSuccess: done,
    }),

    scopes: useMutation({
      mutationFn: (body: { client_id: string; max_scopes: string[] | null }) =>
        api.post<void>("/admin/mcp-oauth/clients/scopes", body),
      onSuccess: done,
    }),
  };
}


export const useOAuthPolicy = () =>
  useQuery({
    queryKey: POLICY,
    queryFn: ({ signal }) => api.get<OAuthPolicy>("/oauth/policy", signal),
  });

export function useSaveOAuthPolicy() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: OAuthPolicySave) => api.put<OAuthPolicy>("/oauth/policy", payload),
    onSuccess: (saved) => {
      client.setQueryData(POLICY, saved);

      void client.invalidateQueries({ queryKey: CLIENTS });
    },
  });
}

export const useMyOAuthGrants = () =>
  useQuery({
    queryKey: GRANTS,
    queryFn: ({ signal }) => api.get<OAuthGrantOut[]>("/oauth/grants", signal),
  });

export function useRevokeOAuthGrant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (clientId: string) =>
      api.post<void>("/oauth/grants/revoke", { client_id: clientId }),
    onSuccess: () => client.invalidateQueries({ queryKey: GRANTS }),
  });
}

export const consentInfo = (request: string) =>
  api.get<OAuthConsentInfo>(`/oauth/consent?request=${encodeURIComponent(request)}`);


export const decideConsent = (request: string, approve: boolean, scopes?: string[]) =>
  api.post<OAuthConsentResult>("/oauth/consent", { request, approve, scopes });


export const deviceInfo = (userCode: string) =>
  api.post<OAuthDeviceInfo>("/oauth/device/lookup", { user_code: userCode });

export const decideDevice = (userCode: string, approve: boolean, scopes?: string[]) =>
  api.post<void>("/oauth/device/decide", { user_code: userCode, approve, scopes });


export function formatUserCode(value: string): string {
  const letters = value
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 8);
  return letters.length > 4 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : letters;
}


export const SCOPE_GROUPS = [
  "mcp:query",
  "mcp:sql",
  "mcp:reports",
  "mcp:factory",
  "mcp:source",
  "mcp:write",
  "mcp:propose",
] as const;
const READ_GROUPS = SCOPE_GROUPS.slice(0, 4);

export const PAT_DEFAULT_GROUPS: readonly ScopeGroup[] = READ_GROUPS;
export type ScopeGroup = (typeof SCOPE_GROUPS)[number];


export function expandScopes(scopes: readonly string[]): string[] {
  const have = new Set(scopes);
  if (have.has("mcp:read")) READ_GROUPS.forEach((g) => have.add(g));
  return SCOPE_GROUPS.filter((g) => have.has(g));
}


export function scopeShort(scope: string): string {
  if (scope === "mcp:query") return translate("host:m_590a4e600ccb");
  if (scope === "mcp:sql") return "SQL";
  if (scope === "mcp:reports") return translate("host:m_d80bcc7e20e8");
  if (scope === "mcp:factory") return translate("host:m_2988c9eec7b5");
  if (scope === "mcp:source") return translate("host:m_7d1057068ba5");
  if (scope === "mcp:write") return translate("host:m_cd91afcfc166");
  if (scope === "mcp:propose") return translate("host:m_d4674574a3b0");
  return scope;
}


export function safeRedirect(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}



export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  } catch {
    return false;
  }
}



export function consentLoginUrl(current: string, provider: string | null): string {
  const query = new URLSearchParams({ next: current });
  if (provider) query.set("via", provider);
  return `/login?${query.toString()}`;
}


export function scopeText(scope: string): string {
  if (scope === "mcp:read") return translate("host:m_037088376bf8");

  if (scope === "mcp:query") return translate("host:m_0d729656cc90");
  if (scope === "mcp:sql") return translate("host:m_6327a3db890f");
  if (scope === "mcp:reports") return translate("host:m_d45e7aa03c3f");
  if (scope === "mcp:factory") return translate("host:m_8dda38ec2749");
  if (scope === "mcp:propose") return translate("host:m_e3c83b22a940");

  if (scope === "mcp:source") return translate("host:m_5c7a255113b3");

  if (scope === "mcp:write") return translate("host:m_3b32b30c2549");
  return scope;
}
