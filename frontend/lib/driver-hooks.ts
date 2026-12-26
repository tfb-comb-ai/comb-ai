"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";
import type {
  DriversOverview,
  JdbcDriverOut,
  RollingJobOut,
  SemanticServerRestartOut,
} from "./contracts.gen";
import { refreshFast } from "./drivers";

const DRIVERS = ["drivers-overview"];

export const useDrivers = () =>
  useQuery({
    queryKey: DRIVERS,
    queryFn: ({ signal }) => api.get<DriversOverview>("/admin/drivers", signal),
    refetchInterval: (query) => (refreshFast(query.state.data?.jdbc) ? 3000 : 10000),
  });

function useDriverMutation<T, V>(fn: (vars: V) => Promise<T>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void client.invalidateQueries({ queryKey: DRIVERS }),
  });
}

export const useUploadDriver = () =>
  useDriverMutation((file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.post<JdbcDriverOut>("/admin/drivers/jdbc", form);
  });

export const useDownloadDriver = () =>
  useDriverMutation((driver: string) =>
    api.post<JdbcDriverOut>(`/admin/drivers/jdbc/${encodeURIComponent(driver)}/download`),
  );

export const useDeleteDriver = () =>
  useDriverMutation((id: string) =>
    api.delete<JdbcDriverOut>(`/admin/drivers/jdbc/${encodeURIComponent(id)}`),
  );

export const useDefaultDriver = () =>
  useDriverMutation((driver: string) =>
    api.post<JdbcDriverOut>(`/admin/drivers/jdbc/${encodeURIComponent(driver)}/default`),
  );

export const useActivateDriver = () =>
  useDriverMutation((id: string) =>
    api.post<JdbcDriverOut>(`/admin/drivers/jdbc/${encodeURIComponent(id)}/activate`),
  );



export const useDriversRestart = () =>
  useDriverMutation(async (plan: { rolling: boolean; workers: boolean }) => {
    if (plan.workers)
      await api.post<SemanticServerRestartOut>("/admin/semantic-server/restart", {
        services: ["cube-refresh-worker"],
      });
    if (plan.rolling) await api.post<RollingJobOut>("/admin/semantic-server/rolling-restart");
  });
