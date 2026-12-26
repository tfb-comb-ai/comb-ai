"use client";


import { useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";

import { ApplyDialog } from "@/components/code/apply-dialog";
import { applyRequestsKey, isPendingRequest } from "@/components/code/request-notice";
import { currentApplyAsk, settleApplyAsk, subscribeApplyAsk } from "@/lib/apply-host";
import { modelApplyText } from "@/lib/model-apply-text";

export function ApplyHost() {
  const ask = useSyncExternalStore(subscribeApplyAsk, currentApplyAsk, () => null);
  const client = useQueryClient();
  if (!ask) return null;
  return (
    <ApplyDialog
      key={`${ask.item.kind}:${ask.item.code}:${ask.item.op}`}
      spaceId={ask.spaceId}
      name={ask.name}
      item={ask.item}
      request={ask.request}
      withReports={ask.withReports}
      onClose={() => settleApplyAsk(null)}
      onQueued={(record) => {
        void client.invalidateQueries({ queryKey: applyRequestsKey(ask.spaceId) });
        toast.success(
          isPendingRequest(record) ? modelApplyText.submitted() : modelApplyText.queued(),
        );
        settleApplyAsk(record);
      }}
    />
  );
}
