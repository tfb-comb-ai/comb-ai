"use client";






import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { ApplyDialog } from "@/components/code/apply-dialog";
import { ApplyProgress } from "@/components/code/apply-progress";
import { applyRequestsKey, isPendingRequest } from "@/components/code/request-notice";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { applyInFlight } from "@/lib/code-apply";
import { fetchResource } from "@/lib/code-change";
import type { CodeApplyItem, CodeApplyRecord } from "@/lib/contracts.gen";
import { modelApplyText } from "@/lib/model-apply-text";

export function DatasetApply({
  spaceId,
  code,
  name,
  disabled,
  discardDraft = true,
  request = false,
  base,
  prepare,
  onApplied,
  onDiscardMine,
}: {
  spaceId: string;
  code: string;
  name: string;
  disabled: boolean;

  discardDraft?: boolean;

  request?: boolean;


  base?: Record<string, string>;

  prepare: () => Promise<Record<string, unknown> | null>;

  onApplied: (definition: Record<string, unknown>, commit: string | null | undefined) => void;

  onDiscardMine?: () => void;
}) {
  useLocale();
  const [item, setItem] = useState<CodeApplyItem | null>(null);
  const [sent, setSent] = useState<Record<string, unknown> | null>(null);
  const [applying, setApplying] = useState<CodeApplyRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();

  async function open() {
    setBusy(true);
    try {
      const definition = await prepare();
      if (!definition) return;

      const files = base ?? (await fetchResource(spaceId, null, "dataset", code))?.files ?? {};
      setItem({
        kind: "dataset",
        code,
        op: "save",
        definition,
        base: files,
        ...(Object.keys(files).length ? {} : { directory: code }),
      } as CodeApplyItem);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {applying ? (
        <ApplyProgress
          key={applying.id}
          spaceId={spaceId}
          record={applying}
          onDone={(record) => {
            setApplying(record);
            if (record.state === "applied" && sent) onApplied(sent, record.candidate_commit);
          }}
        />
      ) : null}
      <Button
        size="sm"
        data-testid="dataset-apply"
        disabled={disabled || busy || (!!applying && applyInFlight(applying))}
        onClick={() => void open()}
      >
        {request ? modelApplyText.submitRequest() : modelApplyText.applyLabel()}
      </Button>
      {item && (
        <ApplyDialog
          spaceId={spaceId}
          name={name}
          item={item}
          discardDraft={discardDraft}
          request={request}
          onDiscardMine={onDiscardMine}
          onClose={() => setItem(null)}
          onQueued={(record) => {
            setSent(item.definition as Record<string, unknown>);
            setItem(null);
            void client.invalidateQueries({ queryKey: applyRequestsKey(spaceId) });
            if (isPendingRequest(record)) return void toast.success(modelApplyText.submitted());
            setApplying(record);
            toast.success(modelApplyText.queued());
          }}
        />
      )}
    </>
  );
}
