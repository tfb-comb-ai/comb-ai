"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSpace } from "@/components/space-provider";
import { api, request } from "./api";
import { canBindRowPolicies } from "./row-policy";
import type {
  ColumnSuggestions,
  DataAccessGroupOut,
  DataAccessOverrideOut,
  EffectiveModelAccess,
  MatchChange,
  OverrideBatch,
  OverrideBatchResult,
  PersonRowScope,
  PolicyMember,
  ScopeChangeRequest,
  RowPolicyKey,
  RowPolicyOut,
  RowPolicyReport,
} from "./contracts.gen";

const KEY = ["row-policies"] as const;


export function useRowPolicies(spaceId: string | null, enabled = true) {
  const query = spaceId ? `?space_id=${encodeURIComponent(spaceId)}` : "";
  return useQuery({
    queryKey: [...KEY, spaceId],
    queryFn: ({ signal }) => api.get<RowPolicyOut[]>(`/row-policies${query}`, signal),
    enabled,
  });
}

export function useRowPolicyReport(policyId: string | null) {
  return useQuery({
    queryKey: [...KEY, "report", policyId],
    queryFn: ({ signal }) => api.get<RowPolicyReport>(`/row-policies/${policyId}/report`, signal),
    enabled: !!policyId,
    staleTime: 0,
  });
}


export function useMatchKeys() {
  return useQuery({
    queryKey: ["row-policy-keys"],
    queryFn: ({ signal }) => api.get<RowPolicyKey[]>("/row-policies/identity-keys", signal),
    staleTime: 30_000,
  });
}


export function useMatchChange(policyId: string | null, userMatch: string | null) {
  return useQuery({
    queryKey: [...KEY, "match-change", policyId, userMatch],
    queryFn: ({ signal }) =>
      api.get<MatchChange>(
        `/row-policies/${encodeURIComponent(policyId ?? "")}/match-change?user_match=${encodeURIComponent(userMatch ?? "")}`,
        signal,
      ),
    enabled: !!policyId && !!userMatch,
    staleTime: 0,
  });
}





export function useScopeChange(
  policyId: string | null,
  form: {
    datasetId: string;
    userColumn: string;
    valueColumn: string;
    userMatch: string;
    unrestricted: PolicyMember[];
  },
) {
  const ready =
    !!policyId &&
    !!form.datasetId &&
    !!form.userColumn &&
    !!form.valueColumn &&
    form.userColumn !== form.valueColumn;

  const body: ScopeChangeRequest = {
    dataset_id: form.datasetId,
    user_column: form.userColumn,
    value_column: form.valueColumn,
    user_match: form.userMatch || null,
    unrestricted_members: form.unrestricted.map(({ kind, id }) => ({ kind, id })),
  };
  return useQuery({


    queryKey: ["row-policy-scope-change", policyId, body],
    queryFn: ({ signal }) =>
      api.post<MatchChange>(
        `/row-policies/${encodeURIComponent(policyId ?? "")}/scope-change`,
        body,
        signal,
      ),
    enabled: ready,
    staleTime: 0,
    retry: false,
  });
}


export function useCanBindRowPolicies(
  spaceId: string | null | undefined,
  level: string | undefined,
) {
  const { current, spaces } = useSpace();
  const space = spaceId ? spaces.find((s) => s.id === spaceId) : current;
  return canBindRowPolicies(level, space?.permissions);
}

export function useRowPolicyWrite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      method,
      path,
      body,
    }: {
      method: "POST" | "PUT" | "DELETE";
      path: string;
      body?: unknown;
    }) => request<RowPolicyOut | undefined>(`/row-policies${path}`, { method, body }),
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export const suggestColumns = (datasetId: string) =>
  api.post<ColumnSuggestions>("/row-policies/suggest-columns", { dataset_id: datasetId });

const GROUPS_KEY = ["data-access-groups"] as const;
const OVERRIDES_KEY = ["data-access-overrides"] as const;
const EFFECTIVE_KEY = ["data-access-effective"] as const;


export function useDataAccessGroups(spaceId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...GROUPS_KEY, spaceId],
    queryFn: ({ signal }) =>
      api.get<DataAccessGroupOut[]>(
        `/data-access-groups?space_id=${encodeURIComponent(spaceId)}`,
        signal,
      ),
  });
}

export function useDataAccessGroupWrite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      method,
      path,
      body,
    }: {
      method: "POST" | "PUT" | "DELETE";
      path: string;
      body?: unknown;
    }) => request<DataAccessGroupOut | undefined>(`/data-access-groups${path}`, { method, body }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: GROUPS_KEY });
      void client.invalidateQueries({ queryKey: EFFECTIVE_KEY });
    },
  });
}

function fetchDataAccessOverrides(spaceId: string, signal?: AbortSignal) {
  return api.get<DataAccessOverrideOut[]>(
    `/data-access-groups/overrides?space_id=${encodeURIComponent(spaceId)}`,
    signal,
  );
}

function fetchEffectiveModelAccess(
  spaceId: string,
  userId: string,
  model: string,
  signal?: AbortSignal,
) {
  return api.get<EffectiveModelAccess>(
    `/data-access-groups/effective?space_id=${encodeURIComponent(spaceId)}&user_id=${encodeURIComponent(userId)}&model=${encodeURIComponent(model)}`,
    signal,
  );
}


export function useDataAccessOverrides(spaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...OVERRIDES_KEY, spaceId],
    queryFn: ({ signal }) => fetchDataAccessOverrides(spaceId, signal),
    enabled: !!spaceId && enabled,
  });
}


export function useEffectiveModelAccess(
  spaceId: string,
  userId: string,
  model: string,
  enabled = true,
) {
  return useQuery({
    queryKey: [...EFFECTIVE_KEY, spaceId, userId, model],
    queryFn: ({ signal }) => fetchEffectiveModelAccess(spaceId, userId, model, signal),
    enabled: !!spaceId && !!userId && !!model && enabled,
  });
}


export function useSavePersonOverrides() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: OverrideBatch) =>
      api.put<OverrideBatchResult>("/data-access-groups/overrides/person", body),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: OVERRIDES_KEY });
      void client.invalidateQueries({ queryKey: EFFECTIVE_KEY });
    },
  });
}


export function usePersonRowScopes(spaceId: string, userId: string) {
  return useQuery({
    queryKey: [...KEY, "person", spaceId, userId],
    queryFn: ({ signal }) =>
      api.get<PersonRowScope[]>(
        `/row-policies/person?space_id=${encodeURIComponent(spaceId)}&user_id=${encodeURIComponent(userId)}`,
        signal,
      ),
    enabled: !!spaceId && !!userId,
  });
}
