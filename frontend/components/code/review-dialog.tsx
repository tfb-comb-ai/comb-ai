"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BlockerList, PreflightSummary } from "@/components/code/preflight-summary";
import { StageLine } from "@/components/code/publish-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { UserRef } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { CodePublishRequestItem } from "@/lib/contracts.gen";
import { t } from "@/lib/draft-text";
import { stageOf, usePreflight, usePublication } from "@/lib/publish";
import { reviewState, useApprove, useReturn } from "@/lib/publish-requests";

const fail = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error));






export function ReviewDialog({
  spaceId,
  item,
  onClose,
}: {

  spaceId: string;
  item: CodePublishRequestItem;
  onClose: () => void;
}) {
  useLocale();
  const client = useQueryClient();
  const preflight = usePreflight(spaceId, item.id);
  const approve = useApprove(spaceId);
  const sendBack = useReturn(spaceId);
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const result = approve.data;
  const published = result?.state === "published";
  const progress = usePublication(spaceId, item.id, published);
  const stage = progress.data ? stageOf(progress.data) : null;
  const state = reviewState(item, preflight.data);
  const busy = approve.isPending || sendBack.isPending;

  const [titleBefore, titleAfter] = t.reviewTitle("\u0001").split("\u0001");
  const refresh = () => void client.invalidateQueries({ queryKey: ["code"] });

  function doApprove() {
    approve.mutate({ changeId: item.id }, { onSuccess: refresh, onError: fail });
  }
  function doReturn() {
    sendBack.mutate(
      { changeId: item.id, comment: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t.returnedTo(item.created_by_name));
          refresh();
          onClose();
        },
        onError: fail,
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent data-testid="review-dialog">
        <DialogHeader>
          <DialogTitle>
            {titleBefore}
            <UserRef id={item.created_by} name={item.created_by_name} plain />
            {titleAfter}
          </DialogTitle>
          <DialogDescription>{item.title}</DialogDescription>
        </DialogHeader>

        {!result && (
          <PreflightSummary
            preflight={preflight.data}
            loading={preflight.isPending}
            failed={preflight.isError}
          />
        )}

        {!result && state.reason === "stale_work" && (
          <p role="alert" data-testid="review-stale" className="text-destructive text-sm">
            {t.reviewStale(item.stale_work)}
          </p>
        )}

        {!result && returning && (
          <label className="grid gap-1.5 text-sm">
            <span className="text-muted-foreground">{t.returnReasonLabel()}</span>
            <Textarea
              autoFocus
              rows={3}
              maxLength={500}
              value={reason}
              placeholder={t.returnReasonPlaceholder()}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        )}

        {result?.state === "blocked" && <BlockerList blockers={result.blockers} />}

        {result?.state === "awaiting_approval" && (
          <p className="text-sm" role="status">
            {t.approvedWaiting()}
          </p>
        )}

        {(published || approve.isPending) && <StageLine stage={published ? stage : null} />}

        <DialogFooter>
          {result ? (
            <Button onClick={onClose}>
              {result.state === "blocked" ? t.gotIt() : t.closeDialog()}
            </Button>
          ) : returning ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setReturning(false)}>
                {translate("common:codeRepo.cancel")}
              </Button>
              <Button disabled={busy || reason.trim() === ""} onClick={doReturn}>
                {sendBack.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {t.confirmReturn()}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={onClose}>
                {translate("common:codeRepo.cancel")}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setReturning(true)}>
                {t.returnChanges()}
              </Button>
              <Button
                disabled={busy || preflight.isPending || !state.canApprove}
                onClick={doApprove}
              >
                {approve.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {t.approvePublish()}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
