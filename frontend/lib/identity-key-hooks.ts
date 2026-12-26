"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";
import type { IdentityKeyOut, IdentityKeySave, UserKeyOut, UserKeySet } from "./contracts.gen";

const KEYS = ["identity-keys"] as const;


export function useIdentityKeys(tenantId: string) {
  return useQuery({
    queryKey: [...KEYS, tenantId],
    queryFn: ({ signal }) =>
      api.get<IdentityKeyOut[]>(
        `/admin/identity-keys?tenant_id=${encodeURIComponent(tenantId)}`,
        signal,
      ),

    staleTime: 0,
  });
}


export function useSaveIdentityKey(tenantId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: IdentityKeySave }) =>
      api.put<IdentityKeyOut>(
        `/admin/identity-keys/${encodeURIComponent(tenantId)}/${encodeURIComponent(id)}`,
        body,
      ),
    onSuccess: () => void client.invalidateQueries({ queryKey: KEYS }),
  });
}


export function useDeleteIdentityKey(tenantId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.delete<void>(
        `/admin/identity-keys/${encodeURIComponent(tenantId)}/${encodeURIComponent(id)}`,
      ),
    onSuccess: () => void client.invalidateQueries({ queryKey: KEYS }),
  });
}

const USER_KEYS = (userId: string) => ["users", userId, "keys"] as const;


export function useUserKeys(userId: string | null) {
  return useQuery({
    enabled: userId !== null,
    queryKey: USER_KEYS(userId ?? ""),
    queryFn: ({ signal }) =>
      api.get<UserKeyOut[]>(`/users/${encodeURIComponent(userId ?? "")}/keys`, signal),

    staleTime: 0,
  });
}


export function useSetUserKey(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ keyId, body }: { keyId: string; body: UserKeySet }) =>
      api.put<UserKeyOut>(
        `/users/${encodeURIComponent(userId)}/keys/${encodeURIComponent(keyId)}`,
        body,
      ),

    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["users"] });
      void client.invalidateQueries({ queryKey: KEYS });
    },
  });
}
