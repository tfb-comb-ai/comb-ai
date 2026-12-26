"use client";

import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  Maximize2,
  MoreHorizontal,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CARD, CARD_QUIET, CARD_WAITING } from "@/components/assistant/card-shell";
import { Download } from "@/components/icons/animated";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { useAssistantActions, useAssistantIndex } from "@/components/assistant/assistant-context";
import { ModelGoneNotice } from "@/components/assistant/model-gone-notice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { repairMessage } from "@/lib/assistant/charts";
import { assertExportable } from "@/lib/assistant/export";
import { t } from "@/lib/assistant/text";
import { ait } from "@/lib/office/ai/text";
import type { UiPart } from "@/lib/assistant/tool-groups";
import { saveToDownloadCenter } from "@/lib/download-center";
import {
  LightdashInlineChart,
  useOpenInExplorer,
  type InlineChartHandle,
  type InlineChartState,
} from "@/lightdash/adapter";

const HEIGHT = 320;
const ENLARGED_HEIGHT = 520;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));







export function ChartCard({ part }: { part: UiPart }) {
  const { locale: uiLocale } = useLocale();
  const index = useAssistantIndex();
  const client = useQueryClient();
  const { sendText, sessionId, openArtifact } = useAssistantActions();
  const openInExplorer = useOpenInExplorer();
  const handle = useRef<InlineChartHandle | null>(null);
  const [state, setState] = useState<{
    value: InlineChartState;
    message?: string;
    forbidden?: boolean;
    gone?: boolean;
  }>({ value: "loading" });
  const [enlarged, setEnlarged] = useState(false);
  const [showQuery, setShowQuery] = useState(false);

  const output = part.output as { chart_id?: string } | undefined;
  const chartId = String(output?.chart_id ?? "");
  const versions = index.charts.get(chartId) ?? [];
  const own = Math.max(
    0,
    versions.findIndex((v) => v.toolCallId === part.toolCallId),
  );
  const [picked, setPicked] = useState<number | null>(null);
  const shownIndex = picked ?? own;
  const shown = versions[shownIndex];

  if (part.state !== "output-available") {
    return (
      <div className={cn(CARD, CARD_QUIET, "p-3")} role="status" aria-label={t.drawing()}>
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="mt-2 h-40 w-full" />
      </div>
    );
  }

  const request = shown ? index.queries.get(shown.queryId) : undefined;
  if (!shown || !request) {
    return (
      <div className="text-muted-foreground rounded-[14px] border border-dashed p-3 text-sm">
        {t.chartQueryMissing()}
      </div>
    );
  }

  const spec = shown.spec;
  const title = ("title" in spec && spec.title) || t.chart();
  const subtitle = "subtitle" in spec ? spec.subtitle : undefined;
  const fileBase = String(title).replace(/[\\/:*?"<>|]+/g, "_");


  const exportable = async (make: () => Promise<Blob> | Blob) => {
    await assertExportable([request.model_id]);
    return make();
  };
  const save = async (make: () => Promise<Blob> | Blob, name: string, type: string) => {
    try {
      await saveToDownloadCenter(await make(), name, type);
    } catch (error) {
      toast.error(messageOf(error));
    }
  };

  const toOffice = async () => {
    if (!sessionId) return;
    try {
      const { queryToOffice } = await import("@/lib/office/ai/from-query");
      const detail = await queryToOffice(
        sessionId,
        request as unknown as Record<string, unknown>,
        { title: String(title), sheet: String(title), note: ait.fromQueryNote() },
        shown.queryId,
      );
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sessionId] });
      toast.success(ait.savedAsOffice(detail.title));
      openArtifact?.(detail.id);
    } catch (error) {
      toast.error(messageOf(error));
    }
  };
  const open = async () => {
    try {
      const { dropped } = await openInExplorer(request, spec);
      if (dropped > 0) toast.warning(t.filtersDropped(dropped));
    } catch (error) {
      toast.error(messageOf(error));
    }
  };

  const chart = (height: number) => (
    <LightdashInlineChart
      key={`${shown.toolCallId}-${height}`}
      request={request}
      chart={spec}
      height={height}
      chartRef={height === HEIGHT ? handle : undefined}
      onState={
        height === HEIGHT
          ? (value, message, detail) =>
              setState({ value, message, forbidden: detail?.forbidden, gone: detail?.gone })
          : undefined
      }
    />
  );

  return (
    <figure className={cn(CARD, CARD_QUIET, "min-w-0")} data-slot="assistant-chart">
      <figcaption className="flex items-start justify-between gap-2 px-3 pt-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{title}</div>
          {subtitle ? (
            <div className="text-muted-foreground truncate text-xs">{subtitle}</div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {versions.length > 1 ? (
            <div className="text-muted-foreground flex items-center text-xs">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={t.previousVersion()}
                disabled={shownIndex === 0}
                onClick={() => setPicked(shownIndex - 1)}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <span aria-live="polite">{t.chartVersion(shownIndex + 1, versions.length)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={t.nextVersion()}
                disabled={shownIndex === versions.length - 1}
                onClick={() => setPicked(shownIndex + 1)}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t.chartActions()}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEnlarged(true)}>
                <Maximize2 /> {t.enlarge()}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={state.value !== "ready"}
                onSelect={() =>
                  void save(() => handle.current!.toPng(), `${fileBase}.png`, "image/png")
                }
              >
                <Download /> {t.downloadPng()}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={state.value !== "ready"}
                onSelect={() =>
                  void save(
                    () => exportable(() => handle.current!.toCsv()),
                    `${fileBase}.csv`,
                    "text/csv",
                  )
                }
              >
                <Download /> {t.downloadCsv()}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={state.value !== "ready"}
                onSelect={() =>
                  void save(
                    () => exportable(() => handle.current!.toXlsx()),
                    `${fileBase}.xlsx`,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                  )
                }
              >
                <Download /> {t.downloadXlsx()}
              </DropdownMenuItem>
              {sessionId ? (
                <DropdownMenuItem
                  disabled={state.value !== "ready"}
                  data-action="chart-to-office"
                  onSelect={() => void toOffice()}
                >
                  <FileSpreadsheet /> {ait.saveAsOffice()}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void open()}>
                <ExternalLink /> {t.openInExplore()}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setShowQuery(true)}>
                <Search /> {t.viewQuery()}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </figcaption>
      <div className="relative min-w-0 px-2 pb-2" style={{ minHeight: HEIGHT }}>
        {chart(HEIGHT)}
        {state.value === "loading" ? (
          <div
            className="absolute inset-0 flex items-center justify-center"
            role="status"
            aria-label={t.drawing()}
          >
            <Skeleton className="mx-3 h-[90%] w-full" />
          </div>
        ) : null}
        {state.value === "empty" ? (
          <div className="text-muted-foreground absolute inset-0 flex items-center justify-center text-sm">
            {t.chartEmpty()}
          </div>
        ) : null}
        {state.value === "error" ? (
          <div
            role="alert"
            className="bg-background text-muted-foreground absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm"
          >
            {state.gone ? (
              <ModelGoneNotice
                className="flex-col"
                title={`${title}（chart_id: ${chartId}）`}
                used={[request]}
              />
            ) : (
              <span>{state.forbidden ? t.noPermission() : t.chartFailed(state.message ?? "")}</span>
            )}
            {sendText && !state.forbidden && !state.gone ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => sendText(repairMessage(chartId, state.message ?? ""))}
              >
                {t.askFix()}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <Dialog open={showQuery} onOpenChange={setShowQuery}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t.chartQueryTitle()}</DialogTitle>
            <DialogDescription className="sr-only">{t.viewQuery()}</DialogDescription>
          </DialogHeader>
          <pre className="bg-muted max-h-96 overflow-auto rounded-md p-3 text-xs">
            {JSON.stringify(request, null, 2)}
          </pre>
        </DialogContent>
      </Dialog>
      <Dialog open={enlarged} onOpenChange={setEnlarged}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="sr-only">{t.enlarge()}</DialogDescription>
          </DialogHeader>
          {enlarged ? chart(ENLARGED_HEIGHT) : null}
        </DialogContent>
      </Dialog>
    </figure>
  );
}
