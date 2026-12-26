"use client";





import { ApplyProgress } from "@/components/code/apply-progress";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { applyInFlight } from "@/lib/code-apply";
import type { StashStatus } from "@/lib/code-stash";
import type { CodeApplyRecord } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { modelApplyText as text } from "@/lib/model-apply-text";

export function StashBar({
  spaceId,
  status,
  applying,
  onApplyDone,
  onUseTheirs,
  onKeepMine,
}: {
  spaceId: string;
  status: StashStatus;
  applying: CodeApplyRecord | null;
  onApplyDone: (record: CodeApplyRecord) => void;
  onUseTheirs: () => void;
  onKeepMine: () => void;
}) {
  useLocale();
  return (
    <div
      className="flex items-center gap-2 text-xs"
      data-testid="stash-bar"
      data-status={status.kind}
    >
      {applying && (

        <ApplyProgress key={applying.id} spaceId={spaceId} record={applying} onDone={onApplyDone} />
      )}
      {(status.kind === "pending" || status.kind === "saving") && (
        <span className="text-muted-foreground">{text.stashing()}</span>
      )}
      {status.kind === "saved" && !(applying && applyInFlight(applying)) && (
        <span className="text-muted-foreground">{text.stashed(formatInstant(status.at))}</span>
      )}
      {status.kind === "offline" && (
        <span className="text-destructive" title={status.message}>
          {text.offline(status.message)}
        </span>
      )}
      {status.kind === "conflict" && (
        <span className="text-destructive flex items-center gap-1" data-testid="stash-conflict">
          {text.conflict()}
          {status.theirs && (
            <Button size="xs" variant="outline" onClick={onUseTheirs}>
              {text.useTheirs()}
            </Button>
          )}
          <Button size="xs" variant="outline" onClick={onKeepMine}>
            {text.keepMine()}
          </Button>
        </span>
      )}
    </div>
  );
}
