"use client";

import { useState } from "react";
import { Loader2, Square } from "lucide-react";
import { Download, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";

import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DownloadItem } from "@/lib/contracts.gen";
import {
  formatBytes,
  saveDownloadFile,
  useCancelDownload,
  useDeleteDownload,
  useDownloads,
} from "@/lib/download-center";
import { formatInstant } from "@/lib/format";
import { cn } from "@/lib/utils";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:downloads.${key}`, params);
const ALL = "__all__";
const PAGE = 50;
const STATUSES = ["active", "done", "failed", "cancelled", "expired"] as const;
const KINDS = ["query", "workflow", "model_package", "debug_output", "client_file"] as const;

const KEEP_DAYS = 30;


export default function DownloadsPage() {
  useLocale();
  const [status, setStatus] = useState<string>(ALL);
  const [kind, setKind] = useState<string>(ALL);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const downloads = useDownloads({
    status: status === ALL ? undefined : status,
    kind: kind === ALL ? undefined : kind,
    q: search.trim() || undefined,
    offset,
    limit: PAGE,
  });
  const cancel = useCancelDownload();
  const remove = useDeleteDownload();
  const [savingId, setSavingId] = useState<string | null>(null);
  const items = downloads.data?.items ?? [];
  const total = downloads.data?.total ?? 0;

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
  const resetPage =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setOffset(0);
    };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("title")} description={t("pageDescription", { days: KEEP_DAYS })} />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-60"
          placeholder={t("search")}
          aria-label={t("search")}
          value={search}
          onChange={(event) => resetPage(setSearch)(event.target.value)}
        />
        <Select value={status} onValueChange={resetPage(setStatus)}>
          <SelectTrigger className="w-36" aria-label={t("column.status")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allStatuses")}</SelectItem>
            {STATUSES.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`status.${value === "active" ? "running" : value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={kind} onValueChange={resetPage(setKind)}>
          <SelectTrigger className="w-40" aria-label={t("column.kind")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allKinds")}</SelectItem>
            {KINDS.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`kind.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("column.name")}</TableHead>
                <TableHead>{t("column.kind")}</TableHead>
                <TableHead className="text-right">{t("column.size")}</TableHead>
                <TableHead>{t("column.status")}</TableHead>
                <TableHead>{t("column.created")}</TableHead>
                <TableHead>{t("column.expires")}</TableHead>
                <TableHead className="text-right">{t("column.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {downloads.isLoading &&
                Array.from({ length: 3 }, (_, index) => (
                  <TableRow key={index}>
                    <TableCell colSpan={7}>
                      <Skeleton className="h-5 w-full" />
                    </TableCell>
                  </TableRow>
                ))}
              {!downloads.isLoading && !items.length && (
                <TableRow>
                  <TableCell colSpan={7} className="text-muted-foreground py-10 text-center">
                    {t("empty")}
                  </TableCell>
                </TableRow>
              )}
              {items.map((item) => (
                <TableRow
                  key={item.id}
                  className={cn(item.status === "expired" && "text-muted-foreground")}
                >
                  <TableCell className="max-w-80">
                    <p className="truncate font-medium" title={item.title}>
                      {item.title}
                    </p>
                    {item.status === "failed" && item.error && (
                      <p className="text-destructive truncate text-xs" title={item.error}>
                        {item.error}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>{t(`kind.${item.kind}`)}</TableCell>
                  <TableCell className="figure text-right">
                    {formatBytes(item.size_bytes)}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={item.status}>{t(`status.${item.status}`)}</StatusBadge>
                  </TableCell>
                  <TableCell className="figure">{formatInstant(item.created_at)}</TableCell>
                  <TableCell className="figure">{formatInstant(item.expires_at)}</TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {item.status === "done" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={savingId === item.id}
                          onClick={() => void save(item)}
                        >
                          {savingId === item.id ? (
                            <Loader2 className="animate-spin" />
                          ) : (
                            <Download />
                          )}
                          {t("download")}
                        </Button>
                      )}
                      {item.cancellable && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={cancel.isPending}
                          onClick={() => cancel.mutate(item.id)}
                        >
                          <Square /> {t("cancel")}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${t("delete")} ${item.title}`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(item.id)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <div className="text-muted-foreground flex items-center justify-between text-sm">
        <span>{t("total", { count: total })}</span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE))}
          >
            {t("previous")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={offset + PAGE >= total}
            onClick={() => setOffset(offset + PAGE)}
          >
            {t("next")}
          </Button>
        </div>
      </div>
    </div>
  );
}
