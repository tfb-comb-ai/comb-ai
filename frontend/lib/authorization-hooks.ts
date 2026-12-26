"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, request } from "./api";
import { useSpaceIdentity } from "./space-hooks";
import { spaceQueryKey } from "./space-selection";
import type {
  SpaceRole,
  SpaceGroup,
  ResourceCatalog,
  ResourceAccess,
  ResourcePeopleAccess,
  MemberAccess,
  PermissionCatalog,
  ResourceKind,
} from "./contracts.gen";

type GovernanceResources = {
  roles: SpaceRole[];
  groups: SpaceGroup[];
  resources: ResourceCatalog;
  "permission-catalog": PermissionCatalog;
};

export function useGovernance<K extends keyof GovernanceResources>(
  spaceId: string,
  resource: K,
  enabled = true,
) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: spaceQueryKey(tenant, actor, spaceId, resource),
    queryFn: ({ signal }) =>
      api.get<GovernanceResources[K]>(`/spaces/${encodeURIComponent(spaceId)}/${resource}`, signal),
    enabled: !!actor && !!spaceId && enabled,
    staleTime: 0,
  });
}

export function useResourceAccess(
  spaceId: string,
  kind: ResourceKind,
  resourceId: string,
  userId?: string,
) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: spaceQueryKey(
      tenant,
      actor,
      spaceId,
      `access/${kind}/${resourceId}/${userId ?? "self"}`,
    ),
    queryFn: ({ signal }) =>
      api.get<ResourceAccess>(
        `/spaces/${encodeURIComponent(spaceId)}/resources/${kind}/${encodeURIComponent(resourceId)}/access${userId ? `?user_id=${encodeURIComponent(userId)}` : ""}`,
        signal,
      ),
    enabled: !!actor && !!spaceId && !!resourceId,
    staleTime: 0,
  });
}

export function useMemberAccess(spaceId: string, userId: string) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: spaceQueryKey(tenant, actor, spaceId, `members/${userId}/access`),
    queryFn: ({ signal }) =>
      api.get<MemberAccess>(
        `/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}/access`,
        signal,
      ),
    enabled: !!actor && !!spaceId && !!userId,
    staleTime: 0,
  });
}

export function useResourcePeopleAccess(
  spaceId: string,
  kind: ResourceKind,
  resourceId: string,
  enabled = true,
) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: spaceQueryKey(tenant, actor, spaceId, `people/${kind}/${resourceId}`),
    queryFn: ({ signal }) =>
      api.get<ResourcePeopleAccess>(
        `/spaces/${encodeURIComponent(spaceId)}/resources/${kind}/${encodeURIComponent(resourceId)}/people`,
        signal,
      ),
    enabled: !!actor && !!spaceId && !!resourceId && enabled,
    staleTime: 0,
  });
}

export function useGovernanceWrite(spaceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      method,
      suffix,
      body,
    }: {
      method: "POST" | "PUT" | "DELETE";
      suffix: string;
      body?: unknown;
    }) => request<unknown>(`/spaces/${encodeURIComponent(spaceId)}/${suffix}`, { method, body }),

    onSettled: () => client.invalidateQueries(),
  });
}
