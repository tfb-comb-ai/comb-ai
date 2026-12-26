"use client";





import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { ApplyDialog } from "@/components/code/apply-dialog";
import { applyRequestsKey } from "@/components/code/request-notice";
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
import { approveApply, returnApply } from "@/lib/code-apply";
import type { CodeApplyItem, CodeApplyRecord } from "@/lib/contracts.gen";
import { modelApplyText as text } from "@/lib/model-apply-text";

const label = (record: CodeApplyRecord) =>
  record.title || record.note || record.resources.map((r) => r.code).join("、");

export function ApplyReviewDialog({
  spaceId,
  record,
  onClose,
}: {
  spaceId: string;
  record: CodeApplyRecord;
  onClose: () => void;
}) {
  useLocale();
  const client = useQueryClient();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const items = ((record.request?.items ?? []) as CodeApplyItem[]).filter(Boolean);
  const done = (result: CodeApplyRecord) => {
    void client.invalidateQueries({ queryKey: applyRequestsKey(spaceId) });
    toast.success(result.state === "returned" ? text.returnIt() : text.queued());
    onClose();
  };
  const first = items[0];

  const [titleBefore, titleAfter] = text.requestedBy("\u0001", label(record)).split("\u0001");
  if (first && (first.kind === "model" || first.kind === "dataset"))
    return (
      <ApplyDialog
        spaceId={spaceId}
        name={record.resources[0]?.name || first.code}
        item={first}
        approveId={record.id}
        onClose={onClose}
        onQueued={done}
      />
    );

  async function act(approve: boolean) {
    setBusy(true);
    try {
      done(
        approve
          ? await approveApply(spaceId, record.id, { comment })
          : await returnApply(spaceId, record.id, comment.trim()),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent data-testid="apply-review-dialog">
        <DialogHeader>
          <DialogTitle>
            {titleBefore}
            <UserRef id={record.created_by} name={record.created_by_name} plain />
            {titleAfter}
          </DialogTitle>
          <DialogDescription>
            {record.resources.map((r) => `${r.kind} ${r.code}`).join("、")}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={text.returnReason()}
          maxLength={500}
          rows={2}
        />
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void act(false)}
            data-testid="apply-return"
          >
            {text.returnIt()}
          </Button>
          <Button disabled={busy} onClick={() => void act(true)} data-testid="apply-approve">
            {text.approve()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
