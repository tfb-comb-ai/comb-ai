"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";
import type {
  ClusterOverview,
  InstanceRestartOut,
  JoinTokenCreated,
  JoinTokenOut,
  RollingJobOut,
  SemanticServerOut,
  SemanticServerRestart,
  SemanticServerRestartOut,
  SemanticServerSave,
  SemanticServerStatus,
  ReleaseNotesOut,
  VersionsOut,
} from "./contracts.gen";

const SETTINGS = ["semantic-server-settings"];
const STATUS = ["semantic-server-status"];

export const useSemanticServerSettings = () =>
  useQuery({
    queryKey: SETTINGS,
    queryFn: ({ signal }) => api.get<SemanticServerOut>("/admin/semantic-server/settings", signal),
    refetchOnWindowFocus: false,
  });


export const useSemanticServerStatus = (fast: boolean) =>
  useQuery({
    queryKey: STATUS,
    queryFn: ({ signal }) => api.get<SemanticServerStatus>("/admin/semantic-server/status", signal),
    refetchInterval: fast ? 3000 : 10000,
  });

export function useSaveSemanticServer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: SemanticServerSave) =>
      api.put<SemanticServerOut>("/admin/semantic-server/settings", payload),
    onSuccess: (saved) => {
      client.setQueryData(SETTINGS, saved);
      void client.invalidateQueries({ queryKey: STATUS });
    },
  });
}

export function useRestartSemanticServer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: SemanticServerRestart) =>
      api.post<SemanticServerRestartOut>("/admin/semantic-server/restart", payload),
    onSuccess: () => void client.invalidateQueries({ queryKey: STATUS }),
  });
}



const CLUSTER = ["semantic-server-cluster"];
const TOKENS = ["semantic-server-tokens"];
const VERSIONS = ["semantic-server-versions"];


export const useCluster = () =>
  useQuery({
    queryKey: CLUSTER,
    queryFn: ({ signal }) => api.get<ClusterOverview>(`/admin/semantic-server/cluster`, signal),
    refetchInterval: (query) => (query.state.data?.job?.status === "running" ? 3000 : 10000),
  });

export const useCubeVersions = () =>
  useQuery({
    queryKey: VERSIONS,
    queryFn: ({ signal }) => api.get<VersionsOut>(`/admin/semantic-server/versions`, signal),
    refetchOnWindowFocus: false,
  });


export const useReleaseNotes = (version: string | null) =>
  useQuery({
    queryKey: ["semantic-server-release-notes", version],
    queryFn: ({ signal }) =>
      api.get<ReleaseNotesOut>(`/admin/semantic-server/versions/${version}/notes`, signal),
    enabled: !!version,
    staleTime: 600_000,
    retry: false,
  });





export function useRefreshVersions() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (onlyIfDue?: boolean) =>
      api.post<VersionsOut>(
        `/admin/semantic-server/versions/refresh${onlyIfDue ? "?only_if_due=true" : ""}`,
      ),
    onSuccess: (data) => client.setQueryData(VERSIONS, data),
  });
}


export function useCheckVersionParams() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (version: string) =>
      api.post<VersionsOut>(`/admin/semantic-server/versions/${version}/check`),
    onSuccess: (data) => {
      client.setQueryData(VERSIONS, data);
      void client.invalidateQueries({ queryKey: SETTINGS });
    },
  });
}

export const useJoinTokens = (enabled: boolean) =>
  useQuery({
    queryKey: TOKENS,
    queryFn: ({ signal }) => api.get<JoinTokenOut[]>(`/admin/semantic-server/tokens`, signal),
    enabled,
  });

function useClusterMutation<T, V>(fn: (vars: V) => Promise<T>, also: string[][] = []) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of [CLUSTER, VERSIONS, ...also])
        void client.invalidateQueries({ queryKey: key });
    },
  });
}

export const useCreateJoinToken = () =>
  useClusterMutation(
    (role: "primary" | "extension") =>
      api.post<JoinTokenCreated>(`/admin/semantic-server/tokens`, { role }),
    [TOKENS],
  );

export const useRevokeJoinToken = () =>
  useClusterMutation(
    (id: string) => api.delete<JoinTokenOut>(`/admin/semantic-server/tokens/${id}`),
    [TOKENS],
  );

export const useInstanceAction = () =>
  useClusterMutation(({ id, action }: { id: string; action: "drain" | "undrain" | "restart" }) =>
    api.post<InstanceRestartOut | null>(
      `/admin/semantic-server/instances/${encodeURIComponent(id)}/${action}`,
    ),
  );

export const useRemoveNode = () =>
  useClusterMutation((id: string) =>
    api.delete<void>(`/admin/semantic-server/nodes/${encodeURIComponent(id)}`),
  );

export const useRollingRestart = () =>
  useClusterMutation(() => api.post<RollingJobOut>(`/admin/semantic-server/rolling-restart`));

export function useUpgrade() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (version: string) =>
      api.put<RollingJobOut>("/admin/semantic-server/target-version", { version, deploy: true }),
    onSuccess: async (job) => {

      await client.cancelQueries({ queryKey: CLUSTER });
      client.setQueryData<ClusterOverview>(CLUSTER, (previous) =>
        previous ? { ...previous, job } : previous,
      );
      void client.invalidateQueries({ queryKey: CLUSTER });
      void client.invalidateQueries({ queryKey: VERSIONS });
    },
  });
}

export const useCancelJob = () =>
  useClusterMutation((id: string) =>
    api.post<RollingJobOut>(`/admin/semantic-server/jobs/${id}/cancel`),
  );

export const useSaveClusterSettings = () =>
  useClusterMutation((public_api_url: string) =>
    api.put<ClusterOverview>(`/admin/semantic-server/cluster/settings`, { public_api_url }),
  );
