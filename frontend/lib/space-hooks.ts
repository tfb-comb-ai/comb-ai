"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, request } from "./api";
import type { PersonHit, SpaceSummary, SpaceMemberOut } from "./contracts.gen";
import { useWhoAmI } from "./hooks";
import { spaceQueryKey } from "./space-selection";

export function useSpaceIdentity() {
  const me = useWhoAmI();
  return {
    me,
    tenant: me.data?.tenant_id,
    actor: me.data ? `${me.data.actor_type}:${me.data.actor_id}` : undefined,
  };
}



export function spaceListKey(tenant?: string, actor?: string, counts = false) {
  return spaceQueryKey(tenant, actor, undefined, counts ? "counts" : undefined);
}

export function useSpaces({ counts = false }: { counts?: boolean } = {}) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: spaceListKey(tenant, actor, counts),
    queryFn: ({ signal }) =>
      api.get<SpaceSummary[]>(counts ? "/spaces?counts=true" : "/spaces", signal),
    enabled: !!actor,
  });
}

export function useSpaceCapabilities() {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: spaceQueryKey(tenant, actor, undefined, "capabilities"),
    queryFn: ({ signal }) => api.get<{ can_create_team: boolean }>("/spaces/capabilities", signal),
    enabled: !!actor,
  });
}

type SpaceResources = {
  members: SpaceMemberOut[];
  people: PersonHit[];
};
export function useSpaceResource<K extends keyof SpaceResources>(
  spaceId: string,
  resource: K,
  enabled = true,
) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({
    queryKey: spaceQueryKey(tenant, actor, spaceId, resource),
    queryFn: ({ signal }) =>
      api.get<SpaceResources[K]>(`/spaces/${encodeURIComponent(spaceId)}/${resource}`, signal),
    enabled: !!actor && !!spaceId && enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useSpaceWrite(spaceId?: string) {
  const { tenant, actor } = useSpaceIdentity();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      method,
      suffix = "",
      body,
    }: {
      method: "POST" | "PATCH" | "PUT" | "DELETE";
      suffix?: string;
      body?: unknown;
    }) =>
      request<SpaceSummary | undefined>(
        `/spaces${spaceId ? `/${encodeURIComponent(spaceId)}` : ""}${suffix}`,
        { method, body },
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: spaceQueryKey(tenant, actor) });
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: spaceQueryKey(tenant, actor) });
    },
  });
}


export function useSpacePeopleSearch(spaceId: string) {
  const { tenant, actor } = useSpaceIdentity();
  return {
    searchKey: spaceQueryKey(tenant, actor, spaceId, "people"),
    search: (q: string, signal?: AbortSignal) =>
      api.get<PersonHit[]>(
        `/spaces/${encodeURIComponent(spaceId)}/people?q=${encodeURIComponent(q)}`,
        signal,
      ),
  };
}
