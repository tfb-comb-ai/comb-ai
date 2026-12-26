"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { DeleteDialog } from "@/components/recycle/delete-dialog";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Boxes, Check, Table2, Trash } from "lucide-react";
import { Download, Trash2 } from "@/components/icons/animated";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { StatusBadge } from "@/components/status-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, api } from "@/lib/api";
import type { DownloadItem, PurgeResult } from "@/lib/contracts.gen";
import { DOWNLOADS_KEY } from "@/lib/download-center";
import { formatBytes, formatCount, formatInstant, formatVersionId } from "@/lib/format";
import { useActivateVersion, usePurgePreview, usePurgeVersions, useVersions } from "@/lib/hooks";
import { VersionTableBrowser } from "@/components/storage/version-table-browser";







export function VersionPanel({
  datasetId: sourceId,
  datasetName,
  canMutate = true,
  canDelete = true,
  canBrowse = true,
}: {
  datasetId: string | null;
  datasetName: string;
  canMutate?: boolean;
  canDelete?: boolean;
  canBrowse?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const [browsing, setBrowsing] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const router = useRouter();
  const client = useQueryClient();
  const { data, isLoading } = useVersions(sourceId);
  const activate = useActivateVersion(sourceId ?? "");
  const purge = usePurgeVersions(sourceId ?? "");
  const preview = usePurgePreview(sourceId);


  const [plan, setPlan] = useState<PurgeResult | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);


  async function exportVersion(versionId: string) {
    setExporting(versionId);
    try {
      const item = await api.post<DownloadItem>(
        `/datasets/${encodeURIComponent(sourceId!)}/versions/${encodeURIComponent(versionId)}/export`,
      );
      void client.invalidateQueries({ queryKey: DOWNLOADS_KEY });
      toast.success(translate("common:downloads.queued", { title: item.title }), {
        description: translate("common:downloads.queuedHint"),
        action: {
          label: translate("common:downloads.viewAll"),
          onClick: () => router.push("/downloads"),
        },
      });
    } catch (error) {
      toast.error(translate("common:downloads.queueFailed"), {
        description: error instanceof Error ? error.message : translate("host:m_4af4331eb2a6"),
      });
    } finally {
      setExporting(null);
    }
  }


  const totals = (data ?? []).reduce(
    (acc, v) => ({
      total: acc.total + (v.bytes_total ?? 0),
      reclaimable: acc.reclaimable + (v.bytes_reclaimable ?? 0),
    }),
    { total: 0, reclaimable: 0 },
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-muted-foreground text-xs font-medium">
          {" "}
          {translate("host:m_0e05470a0196")}{" "}
          <span className="ml-2 font-normal">{translate("host:m_1e4f342111d6")}</span>
        </h2>
        <Button
          variant="outline"
          size="sm"
          disabled={!canMutate || !sourceId || preview.isPending || purge.isPending}
          onClick={() =>
            preview.mutate(undefined, {
              onSuccess: (result) =>
                result.versions.length === 0
                  ? toast.info(translate("host:m_6bf66a3583f1"), {
                      description: translate("host:m_76ae32b56661"),
                    })
                  : setPlan(result),
              onError: (error) =>
                toast.error(translate("host:m_9094e63b8f45"), {
                  description:
                    error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
                }),
            })
          }
        >
          {preview.isPending ? <Spinner /> : <Trash />} {translate("host:m_c7189330ab21")}{" "}
        </Button>
      </div>

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : (data ?? []).length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Boxes />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_222e3eeb3120")}</EmptyTitle>
                <EmptyDescription>{translate("host:m_0f942eff9e20")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>
                      {" "}
                      {translate("host:m_5f76b2bf82dd")}{" "}
                      <span className="text-muted-foreground font-normal">UTC</span>
                    </TableHead>
                    <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                    <TableHead>
                      {" "}
                      {translate("host:m_5c04175c4536")}{" "}
                      <span className="text-muted-foreground font-normal">
                        {translate("host:m_bf4ad761840f")}
                      </span>
                    </TableHead>
                    <TableHead className="text-right">{translate("host:m_b64884b06989")}</TableHead>
                    <TableHead className="text-right">{translate("host:m_c0aa76aebce6")}</TableHead>
                    <TableHead className="pr-8 text-right">
                      {translate("host:m_cc3e95e95dab")}
                    </TableHead>
                    <TableHead className="text-right">{translate("host:m_ed31fbb483ee")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data ?? []).map((version) => {
                    const rows = Object.values(version.row_counts ?? {}).reduce((a, b) => a + b, 0);
                    return (
                      <TableRow key={version.version_id}>
                        <TableCell className="figure text-xs whitespace-nowrap">
                          {formatVersionId(version.version_id)}
                          {version.is_current ? (
                            <Badge className="ml-2 h-4 rounded-sm px-1 text-[10px] font-medium">
                              {" "}
                              {translate("host:m_cb62ebd689ee")}{" "}
                            </Badge>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={version.status} />
                        </TableCell>
                        <TableCell className="figure text-xs whitespace-nowrap">
                          {formatInstant(version.created_at)}
                        </TableCell>
                        <TableCell className="figure text-right text-xs">
                          {formatCount(rows)}
                        </TableCell>
                        <TableCell className="figure text-right text-xs">
                          {formatBytes(version.bytes_total)}
                        </TableCell>


                        <TableCell className="figure pr-8 text-right text-xs">
                          {(version.bytes_reclaimable ?? 0) < (version.bytes_total ?? 0) ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="text-warning-foreground cursor-default underline decoration-dotted underline-offset-2">
                                  {formatBytes(version.bytes_reclaimable)}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="left" className="max-w-56">
                                {" "}
                                {translate("host:m_9cf86f6870f5")}{" "}
                              </TooltipContent>
                            </Tooltip>
                          ) : (
                            formatBytes(version.bytes_reclaimable)
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            {canBrowse && version.status === "ready" ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setBrowsing(version.version_id)}
                              >
                                <Table2 /> {translate("host:m_57db08d36305")}{" "}
                              </Button>
                            ) : null}
                            {sourceId && version.status === "ready" ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={exporting === version.version_id}
                                title={translate("common:codeRepo.platform.export.hint")}
                                onClick={() => void exportVersion(version.version_id)}
                              >
                                {exporting === version.version_id ? <Spinner /> : <Download />}{" "}
                                {translate("common:codeRepo.platform.export.action")}
                              </Button>
                            ) : null}
                            {version.is_current || version.status !== "ready" ? null : (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!canMutate || activate.isPending}
                                onClick={() =>
                                  activate.mutate(version.version_id, {
                                    onSuccess: () =>
                                      toast.success(translate("host:m_bc0309d0075f"), {
                                        description: translate("host:m_d8aaca0f51b1", {
                                          v0: formatVersionId(version.version_id),
                                        }),
                                      }),
                                    onError: (error) =>
                                      toast.error(translate("host:m_d08fd4224abc"), {
                                        description:
                                          error instanceof ApiError
                                            ? error.message
                                            : translate("host:m_4af4331eb2a6"),
                                      }),
                                  })
                                }
                              >
                                {activate.isPending && activate.variables === version.version_id ? (
                                  <Spinner />
                                ) : (
                                  <Check />
                                )}{" "}
                                {translate("host:m_21c86745003a")}{" "}
                              </Button>
                            )}


                            {version.is_current ? null : (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="text-muted-foreground hover:text-destructive size-8"
                                    disabled={!canDelete}
                                    aria-label={translate("host:m_ceaf358c6355", {
                                      v0: version.version_id,
                                    })}
                                    onClick={() => setPendingDelete(version.version_id)}
                                  >
                                    <Trash2 />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>{translate("host:m_f28ca88fbb5e")}</TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {(data ?? []).length > 0 ? (
        <p className="text-muted-foreground text-xs">
          {" "}
          {translate("host:m_76e547a8fa54")} <span className="figure">{data!.length}</span>{" "}
          {translate("host:m_b3dc816526b2")}{" "}
          <span className="figure">{formatBytes(totals.total)}</span>
          {translate("host:m_6080eb1f1b36")}{" "}
          <span className="figure">{formatBytes(totals.reclaimable)}</span>{" "}
          {translate("host:m_7b0fadcb868d")}{" "}
        </p>
      ) : null}



      <AlertDialog open={plan !== null} onOpenChange={(open) => !open && setPlan(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {" "}
              {translate("host:m_9d2998cca517")} {plan?.versions.length}{" "}
              {translate("host:m_757a27b5e483")} {formatBytes(plan?.bytes_reclaimable)}？
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>{translate("host:m_ed1f5a907d80")}</p>
                <ScrollArea className="max-h-56 rounded-sm border">
                  <div className="divide-y">
                    {(plan?.versions ?? []).map((v) => (
                      <div
                        key={v.version_id}
                        className="flex items-center justify-between gap-3 px-2.5 py-1.5 text-xs"
                      >
                        <span className="figure">{formatVersionId(v.version_id)}</span>
                        <span className="text-muted-foreground">
                          {v.reason === "orphan"
                            ? translate("host:m_9cafbbad9ee7")
                            : translate("host:m_3bd4bf281bbc")}
                        </span>
                        <span className="figure">{formatBytes(v.bytes_reclaimable)}</span>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                purge.mutate(undefined, {
                  onSuccess: (result) =>
                    toast.success(
                      translate("host:m_57175bd8c06b", { v0: result.versions.length }),
                      {
                        description: translate("host:m_a608544a68e4", {
                          v0: formatBytes(result.bytes_reclaimable),
                        }),
                      },
                    ),
                  onError: (error) =>
                    toast.error(translate("host:m_09e7b98edc4d"), {
                      description:
                        error instanceof ApiError
                          ? error.message
                          : translate("host:m_4af4331eb2a6"),
                    }),
                })
              }
            >
              {" "}
              {translate("host:m_7ba2d6728fe2")}{" "}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {pendingDelete && (
        <DeleteDialog
          target={{
            name: formatVersionId(pendingDelete),
            path: `/datasets/${encodeURIComponent(sourceId!)}/versions/${encodeURIComponent(pendingDelete)}`,
          }}
          onClose={() => setPendingDelete(null)}
        />
      )}

      <VersionTableBrowser
        dataset={sourceId}
        datasetName={datasetName}
        version={browsing}
        onOpenChange={(open) => !open && setBrowsing(null)}
      />
    </div>
  );
}
