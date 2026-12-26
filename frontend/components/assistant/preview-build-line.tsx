"use client";

import { Wrench } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { t } from "@/lib/assistant/edit-text";
import { previewBuildRepair, usePreviewBuild } from "@/lib/assistant/preview-build";
import { datasetPermissionHint } from "@/lib/dataset-exec";





export function PreviewBuildLine({
  spaceId,
  dataset,
  canRun,
  onRepair,
}: {
  spaceId: string;
  dataset: string;
  canRun: boolean;

  onRepair?: (message: string) => boolean;
}) {
  useLocale();
  const { state, start, starting, error } = usePreviewBuild({ spaceId, dataset });
  if (!canRun) {
    return (
      <p className="text-muted-foreground text-xs" data-slot="preview-build-admin-only">
        {datasetPermissionHint("run")}
      </p>
    );
  }
  const busy = starting || state.status === "pending" || state.status === "running";
  const label =
    state.status === "success"
      ? t.previewBuildSuccess()
      : state.status === "discarded"
        ? t.previewBuildDiscarded()
        : state.status === "failed"
          ? t.previewBuildFailed()
          : busy
            ? t.previewBuildRunning()
            : null;
  return (
    <div className="space-y-1" data-slot="preview-build">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 px-2 text-xs"
          disabled={busy}
          onClick={() => void start()}
          data-slot="preview-build-start"
        >
          {t.previewBuild()}
        </Button>
        {label ? (
          <Badge
            variant={state.status === "failed" ? "destructive" : "secondary"}
            data-slot="preview-build-status"
            data-status={starting ? "pending" : state.status}
          >
            {label}
          </Badge>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">{t.previewBuildHint()}</p>
      {error ? (
        <p
          role="alert"
          className="text-destructive text-xs break-words"
          data-slot="preview-build-error"
        >
          {error}
        </p>
      ) : null}
      {state.status === "failed" ? (
        <div className="space-y-1">
          <p
            role="alert"
            className="text-destructive text-xs break-words whitespace-pre-wrap"
            data-slot="preview-build-error"
          >
            {state.error}
          </p>
          {onRepair ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              data-slot="preview-build-repair"
              onClick={() => onRepair(previewBuildRepair(dataset, state.error))}
            >
              <Wrench /> {t.repairButton()}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
