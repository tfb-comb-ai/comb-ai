"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { DatasetAsset, DatasetAssetPage } from "./contracts.gen";

export type DatasetAssetFilters = {
  search?: string;
  folder_id?: string;
  tag?: string;
  created_by?: string;
  owner_id?: string;
  sort: "updated_at" | "created_at" | "name" | "data_updated_at";
  direction: "asc" | "desc";
  offset: number;
  limit: number;
};

export function useDatasetAssets(filters: DatasetAssetFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  return useQuery({
    queryKey: ["dataset-assets", filters],
    queryFn: () => api.get<DatasetAssetPage>(`/dataset-assets?${params}`),
  });
}

export function useDatasetAsset(id: string | null) {
  return useQuery({
    queryKey: ["dataset-assets", "detail", id],
    queryFn: () => api.get<DatasetAsset>(`/dataset-assets/${encodeURIComponent(id!)}`),
    enabled: Boolean(id),
  });
}
