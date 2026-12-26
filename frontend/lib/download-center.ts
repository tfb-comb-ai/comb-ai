"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { translate } from "@/i18n/runtime";

import { api, ApiError, download } from "./api";
import type { DownloadItem, DownloadPage } from "./contracts.gen";








export const DOWNLOADS_KEY = ["downloads"] as const;



const CHANGED = "shuzi:downloads-changed";

export type DownloadFilters = {
  status?: string;
  kind?: string;
  q?: string;
  offset?: number;
  limit?: number;
};

export function useDownloads(filters: DownloadFilters = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value !== undefined && value !== "") query.set(key, String(value));
  return useQuery({
    queryKey: [...DOWNLOADS_KEY, filters],
    queryFn: ({ signal }) => api.get<DownloadPage>(`/downloads?${query}`, signal),

    refetchInterval: (state) => (state.state.data?.active_count ? 2000 : false),
  });
}

export function onDownloadsChanged(handler: () => void): () => void {
  window.addEventListener(CHANGED, handler);
  return () => window.removeEventListener(CHANGED, handler);
}


export async function queueDownload(
  request: Promise<DownloadItem>,
): Promise<DownloadItem | undefined> {
  try {
    const item = await request;
    window.dispatchEvent(new Event(CHANGED));
    toast.success(translate("common:downloads.queued", { title: item.title }), {
      description: translate("common:downloads.queuedHint"),
    });
    return item;
  } catch (error) {
    toast.error(translate("common:downloads.queueFailed"), {
      description: error instanceof ApiError || error instanceof Error ? error.message : undefined,
    });
    return undefined;
  }
}


export function saveToDownloadCenter(
  content: Blob | string,
  title: string,
  type = "text/plain;charset=utf-8",
): Promise<DownloadItem | undefined> {
  const blob = typeof content === "string" ? new Blob([content], { type }) : content;
  const form = new FormData();
  form.append("title", title);
  form.append("file", blob, title);
  return queueDownload(api.post<DownloadItem>("/downloads/files", form));
}


export function saveDownloadFile(item: Pick<DownloadItem, "id" | "title">): Promise<void> {
  return download(`/downloads/${encodeURIComponent(item.id)}/file`, item.title);
}





export function justFinished(seen: Map<string, string>, items: DownloadItem[]): DownloadItem[] {
  const finished = items.filter(
    (item) =>
      item.status === "done" &&
      (seen.get(item.id) === "pending" || seen.get(item.id) === "running"),
  );
  for (const item of items) seen.set(item.id, item.status);
  return finished;
}

export function useCancelDownload() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<DownloadItem>(`/downloads/${encodeURIComponent(id)}/cancel`, {}),
    onSettled: () => client.invalidateQueries({ queryKey: DOWNLOADS_KEY }),
  });
}

export function useDeleteDownload() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/downloads/${encodeURIComponent(id)}`),
    onSettled: () => client.invalidateQueries({ queryKey: DOWNLOADS_KEY }),
  });
}


export function formatBytes(size: number | null | undefined): string {
  if (size == null) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}
