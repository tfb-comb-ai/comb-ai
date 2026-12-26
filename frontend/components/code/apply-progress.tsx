"use client";





import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { FailureDetails } from "@/components/code/failure-issues";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { modelsChanged } from "@/lightdash/adapter";
import { activityStatus, activityText, waitingBehind } from "@/lib/activity";
import { applyText, undoApply } from "@/lib/apply-flow";
import { applyInFlight, getApply } from "@/lib/code-apply";
import type { CodeActivityItem, CodeApplyRecord } from "@/lib/contracts.gen";
import { modelApplyText as text } from "@/lib/model-apply-text";

export const APPLY_POLL_MS = 2000;


const shortTitle = (value: string) => (value.length <= 200 ? value : undefined);

const asItem = (record: CodeApplyRecord) => ({ type: "apply", apply: record }) as CodeActivityItem;


export function progressText(record: CodeApplyRecord): string {
  if (record.state === "applied") return applyText.applied();
  if (record.state === "failed" || record.state === "stale") return text.failed(record.error ?? "");
  const status = activityStatus(asItem(record));
  const stage =
    status === "compiling"
      ? activityText.compiling()
      : status === "switching"
        ? activityText.switching()
        : activityText.queued();
  const behind = waitingBehind(asItem(record));
  return behind ? `${stage} · ${behind}` : stage;
}

export function ApplyProgress({
  spaceId,
  record: initial,
  onDone,
}: {
  spaceId: string;
  record: CodeApplyRecord;
  onDone: (record: CodeApplyRecord) => void;
}) {
  useLocale();
  const [record, setRecord] = useState(initial);
  const [undone, setUndone] = useState(false);

  const reported = useRef(false);
  useEffect(() => {
    if (!applyInFlight(record)) {
      if (reported.current) return;
      reported.current = true;

      if (record.state === "applied") modelsChanged();
      onDone(record);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      getApply(spaceId, record.id, controller.signal)
        .then(setRecord)
        .catch(() => setRecord({ ...record }));
    }, APPLY_POLL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };

  }, [record, spaceId]);
  const flying = applyInFlight(record);
  const failed = record.state === "failed" || record.state === "stale";
  return (
    <span
      className={`flex items-center gap-1 text-xs ${failed ? "text-destructive" : "text-muted-foreground"}`}
      data-testid="apply-progress"
      data-state={record.state}
    >
      {flying && <Loader2 className="size-3 animate-spin" />}

      <span className="max-w-72 truncate" title={shortTitle(progressText(record))}>
        {progressText(record)}
      </span>
      {failed && <FailureDetails error={record.error} issues={record.issues} />}
      {record.state === "applied" && !undone && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void undoApply(spaceId, record.id).then((ok) => ok && setUndone(true))}
        >
          {applyText.undo()}
        </Button>
      )}
    </span>
  );
}
