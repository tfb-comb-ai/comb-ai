"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Download } from "@/components/icons/animated";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import {
  DOWNLOADS_KEY,
  formatBytes,
  justFinished,
  onDownloadsChanged,
  saveDownloadFile,
  useCancelDownload,
  useDownloads,
} from "@/lib/download-center";
import type { DownloadItem } from "@/lib/contracts.gen";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:downloads.${key}`, params);


export function downloadStatusLine(item: DownloadItem): string {
  const status = t(`status.${item.status}`);
  if (item.status === "failed" && item.error) return `${status} · ${item.error}`;
  if (item.status === "done") return `${status} · ${formatBytes(item.size_bytes)}`;
  if (item.status === "expired") return t("expiredHint");
  return status;
}


export function DownloadCenterButton() {
  useLocale();
  const client = useQueryClient();
  const downloads = useDownloads({ limit: 10 });
  const cancel = useCancelDownload();
  const [savingId, setSavingId] = useState<string | null>(null);
  const seen = useRef(new Map<string, string>());
  const items = downloads.data?.items ?? [];


  useEffect(
    () => onDownloadsChanged(() => void client.invalidateQueries({ queryKey: DOWNLOADS_KEY })),
    [client],
  );


  useEffect(() => {
    for (const item of justFinished(seen.current, items))
      toast.success(t("ready", { title: item.title }), {
        id: `download-ready-${item.id}`,
        action: { label: t("download"), onClick: () => void saveDownloadFile(item) },
      });
  }, [items]);

  const save = async (item: DownloadItem) => {
    setSavingId(item.id);
    try {
      await saveDownloadFile(item);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("expiredHint"));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label={t("title")}>
          <Download />
          {(downloads.data?.active_count ?? 0) > 0 && (
            <span className="bg-primary absolute top-1 right-1 size-1.5 rounded-full" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverTitle>{t("title")}</PopoverTitle>
        <div className="mt-2 flex max-h-80 flex-col gap-1 overflow-y-auto">
          {!items.length && (
            <p className="text-muted-foreground py-4 text-center text-sm">{t("empty")}</p>
          )}
          {items.map((item) => (
            <div
              key={item.id}
              className="hover:bg-muted flex items-center gap-2 rounded-md p-2 text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" title={item.title}>
                  {item.title}
                </p>
                <p className="text-muted-foreground truncate text-xs">{downloadStatusLine(item)}</p>
              </div>
              {item.status === "done" && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={savingId === item.id}
                  onClick={() => void save(item)}
                >
                  {savingId === item.id ? <Loader2 className="animate-spin" /> : t("download")}
                </Button>
              )}
              {item.cancellable && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={cancel.isPending}
                  onClick={() => cancel.mutate(item.id)}
                >
                  {t("cancel")}
                </Button>
              )}
            </div>
          ))}
        </div>
        <div className="mt-2 border-t pt-2 text-right">
          <Button asChild variant="link" size="sm">
            <Link href="/downloads">{t("viewAll")}</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
