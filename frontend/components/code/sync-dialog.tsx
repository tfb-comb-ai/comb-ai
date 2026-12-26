"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { kindLabel } from "@/components/code/preflight-summary";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useCodeChange } from "@/lib/code-change";
import { canApply, groupConflicts, useSync } from "@/lib/code-sync";
import type { CodeConflictItem, CodeSyncResult } from "@/lib/contracts.gen";
import { t } from "@/lib/draft-text";

type Choices = Record<string, "mine" | "latest">;

const SHORT = 80;
const short = (text: string) => (text.length > SHORT ? `${text.slice(0, SHORT)}…` : text);


function optionLabels(item: CodeConflictItem): { mine: string; latest: string } {
  const deleted = t.choiceDeleted();
  const mine = item.mine ?? null;
  const latest = item.latest ?? null;
  if (item.type === "file_deleted") {
    return {
      mine: mine === null ? t.choiceMine(deleted) : t.choiceKeepMine(),
      latest: latest === null ? t.choiceLatest(deleted) : t.choiceTakeLatest(),
    };
  }
  return {
    mine: t.choiceMine(mine === null ? deleted : short(mine)),
    latest: t.choiceLatest(latest === null ? deleted : short(latest)),
  };
}





export function SyncDialog({
  changeId,
  initial,
  onSynced,
  onClose,
}: {
  changeId: string;
  initial: CodeSyncResult;
  onSynced: (result: CodeSyncResult) => void;
  onClose: () => void;
}) {
  useLocale();
  const { spaceId } = useCodeChange();
  const sync = useSync(spaceId);
  const [current, setCurrent] = useState(initial);
  const [choices, setChoices] = useState<Choices>({});
  const [moved, setMoved] = useState(false);
  const conflicts = current.conflicts ?? [];
  const groups = groupConflicts(conflicts);

  function apply() {
    sync.mutate(
      { changeId, choices, main: current.main },
      {
        onSuccess: (result) => {
          if (result.state === "conflicts") {
            setMoved(result.main !== current.main);
            setCurrent(result);
            setChoices({});
            return;
          }
          onSynced(result);
        },
        onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !sync.isPending && onClose()}>
      <DialogContent data-testid="sync-dialog" className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.syncConflictsTitle()}</DialogTitle>
          <DialogDescription>{t.syncConflictsHint()}</DialogDescription>
        </DialogHeader>
        {moved && (
          <p role="status" data-testid="sync-moved" className="text-destructive text-sm">
            {t.syncMainMoved()}
          </p>
        )}
        <div className="grid gap-4">
          {groups.map((group) => (
            <section key={`${group.resource.kind}:${group.resource.code}`} className="grid gap-2">
              <h3 className="text-sm font-medium">
                {kindLabel(group.resource.kind)} {group.resource.name}
              </h3>
              {group.items.map((item) => {
                const labels = optionLabels(item);
                return (
                  <fieldset
                    key={item.key}
                    className="grid gap-1.5 rounded-md border p-2.5 text-sm"
                    data-testid="conflict-item"
                    data-key={item.key}
                  >
                    <legend className="text-muted-foreground px-1 text-xs">
                      {item.label || t.wholeFile()}
                    </legend>
                    <RadioGroup
                      value={choices[item.key] ?? ""}
                      onValueChange={(value) =>
                        setChoices({ ...choices, [item.key]: value as "mine" | "latest" })
                      }
                    >
                      {(["mine", "latest"] as const).map((side) => (
                        <div key={side} className="flex items-start gap-2">
                          <RadioGroupItem
                            value={side}
                            id={`${item.key}:${side}`}
                            className="mt-0.5"
                          />
                          <Label htmlFor={`${item.key}:${side}`} className="font-normal break-all">
                            {labels[side]}
                          </Label>
                        </div>
                      ))}
                    </RadioGroup>
                  </fieldset>
                );
              })}
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={sync.isPending} onClick={onClose}>
            {translate("common:codeRepo.cancel")}
          </Button>
          <Button disabled={sync.isPending || !canApply(conflicts, choices)} onClick={apply}>
            {sync.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {t.syncApply()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}





export function useSyncLatest(
  changeId: string | undefined,
  onSynced?: () => void,
): { run: () => void; pending: boolean; dialog: ReactNode } {
  const { spaceId } = useCodeChange();
  const client = useQueryClient();
  const sync = useSync(spaceId);
  const [conflicts, setConflicts] = useState<CodeSyncResult | null>(null);

  function done(result: CodeSyncResult) {
    setConflicts(null);
    toast.success(
      result.state === "up_to_date"
        ? t.syncUpToDate()
        : t.syncDone((result.brought_in ?? []).length),
    );
    void client.invalidateQueries({ queryKey: ["code"] });
    onSynced?.();
  }

  function run() {
    if (!changeId) return;
    sync.mutate(
      { changeId },
      {
        onSuccess: (result) => (result.state === "conflicts" ? setConflicts(result) : done(result)),
        onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
      },
    );
  }

  return {
    run,
    pending: sync.isPending,
    dialog:
      conflicts && changeId ? (
        <SyncDialog
          changeId={changeId}
          initial={conflicts}
          onSynced={done}
          onClose={() => setConflicts(null)}
        />
      ) : null,
  };
}
