"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";
import { fromUser } from "./person-match";
import type {
  UserCreate,
  UserIdentityOut,
  UserPatch,
  UserSummary,
  UserTokenCreate,
  UserTokenIssued,
  UserTokenOut,
} from "./contracts.gen";

const USERS = ["users"] as const;

export function useUsers(keyword = "", enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...USERS, keyword],
    queryFn: ({ signal }) =>
      api.get<UserSummary[]>(`/users${keyword ? `?q=${encodeURIComponent(keyword)}` : ""}`, signal),

    staleTime: 0,
  });
}


export const USER_SEARCH_KEY = [...USERS, "picker"] as const;
export const searchUsers = async (q: string, signal?: AbortSignal) =>
  (await api.get<UserSummary[]>(`/users${q ? `?q=${encodeURIComponent(q)}` : ""}`, signal)).map(
    fromUser,
  );







export function useMyAccount() {
  return useQuery({
    queryKey: [...USERS, "me"],
    queryFn: ({ signal }) => api.get<UserSummary>("/users/me", signal),
    retry: false,
  });
}

export function useCreateUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UserCreate) => api.post<UserSummary>("/users", body),
    onSuccess: () => void client.invalidateQueries({ queryKey: USERS }),
  });
}

export function usePatchUser() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UserPatch }) =>
      api.request<UserSummary>(`/users/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: patch,
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: USERS }),
  });
}


export function useSetManager() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, managerId }: { id: string; managerId: string | null }) =>
      api.put<UserSummary>(`/users/${encodeURIComponent(id)}/manager`, { manager_id: managerId }),
    onSuccess: () => void client.invalidateQueries({ queryKey: USERS }),
  });
}

export function useSetPassword() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, password }: { id: string | "me"; password: string }) =>
      api.put<void>(`/users/${encodeURIComponent(id)}/password`, { password }),
    onSuccess: () => void client.invalidateQueries({ queryKey: USERS }),
  });
}







export function useTokens(userId: string | "me" = "me") {
  const base = `/users/${encodeURIComponent(userId)}/tokens`;
  const key = [...USERS, userId, "tokens"];
  const client = useQueryClient();
  const invalidate = () => void client.invalidateQueries({ queryKey: USERS });
  return {
    list: useQuery({
      queryKey: key,
      queryFn: ({ signal }) => api.get<UserTokenOut[]>(base, signal),
      retry: false,
    }),
    create: useMutation({
      mutationFn: (body: UserTokenCreate) => api.post<UserTokenIssued>("/users/me/tokens", body),
      onSuccess: invalidate,
    }),


    remove: useMutation({
      mutationFn: (tokenId: string) => api.delete<void>(`${base}/${encodeURIComponent(tokenId)}`),
      onSuccess: invalidate,
    }),
  };
}

export function useIdentities(userId: string | "me" = "me") {
  const client = useQueryClient();
  return {
    list: useQuery({
      queryKey: [...USERS, userId, "identities"],
      queryFn: ({ signal }) =>
        api.get<UserIdentityOut[]>(`/users/${encodeURIComponent(userId)}/identities`, signal),
      retry: false,


      enabled: userId === "me",
    }),
    unlink: useMutation({
      mutationFn: (identityId: string) =>
        api.delete<void>(
          `/users/${encodeURIComponent(userId)}/identities/${encodeURIComponent(identityId)}`,
        ),
      onSuccess: () => void client.invalidateQueries({ queryKey: USERS }),
    }),
  };
}
