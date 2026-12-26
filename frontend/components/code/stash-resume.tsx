"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { translate } from "@/i18n/runtime";
import { formatInstant } from "@/lib/format";
import { modelApplyText } from "@/lib/model-apply-text";







export function StashResumeDialog({
  updatedAt,
  onKeep,
  onDrop,
}: {
  updatedAt: string;
  onKeep: () => void;
  onDrop: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const drop = () => {
    setBusy(true);
    setError("");
    onDrop()
      .catch((e: unknown) =>
        setError(
          translate("host:m_678a786e4270", { v0: e instanceof Error ? e.message : String(e) }),
        ),
      )
      .finally(() => setBusy(false));
  };
  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        data-testid="stash-resume"
        showCloseButton={false}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{modelApplyText.resume(formatInstant(updatedAt))}</DialogTitle>
          <DialogDescription>{translate("host:m_395b96d79a4b")}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={drop}>
            {modelApplyText.resumeDrop()}
          </Button>
          <Button autoFocus disabled={busy} onClick={onKeep}>
            {modelApplyText.resumeKeep()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
