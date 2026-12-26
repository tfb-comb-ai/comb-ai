"use client";





import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { applyRequestsPath, listApplyRequests, requestFor, withdrawApply } from "@/lib/code-apply";
import type { CodeApplyItem, CodeResourceDocument } from "@/lib/contracts.gen";
import { useWhoAmI } from "@/lib/hooks";
import { modelApplyText as text } from "@/lib/model-apply-text";

export const applyRequestsKey = (spaceId: string) => ["code", "apply-requests", spaceId];

export function useApplyRequests(spaceId: string, enabled = true) {
  return useQuery({
    queryKey: applyRequestsKey(spaceId),
    queryFn: ({ signal }) => listApplyRequests(spaceId, signal),
    enabled: enabled && !!spaceId,
    refetchInterval: 60_000,
    retry: false,
  });
}





export function useRequestedDocument<T extends CodeResourceDocument | null | undefined>(
  spaceId: string,
  document: T,
  enabled: boolean,
): T {
  const me = useWhoAmI().data?.actor_id ?? "";
  const requests = useApplyRequests(spaceId, enabled && !!me && !!document);
  return useMemo(() => {
    if (!enabled || !document) return document;
    const record = requestFor(requests.data ?? [], me, document.kind, document.code);
    const body = record?.request as { items?: CodeApplyItem[] } | null | undefined;
    const item = body?.items?.find(
      (i) => i.kind === document.kind && i.code === document.code && i.op === "save",
    );
    if (!item?.definition) return document;
    return {
      ...document,
      definition: item.definition as CodeResourceDocument["definition"],
      name: item.name || document.name,
    } as T;
  }, [enabled, document, requests.data, me]);
}

export function RequestNotice({
  spaceId,
  kind,
  code,
  since,
}: {
  spaceId: string;
  kind: string;
  code: string;

  since?: string | null;
}) {
  useLocale();
  const me = useWhoAmI().data?.actor_id ?? "";
  const requests = useApplyRequests(spaceId, !!me);
  const client = useQueryClient();
  const mine = requestFor(requests.data ?? [], me, kind, code, since);
  if (!mine) return null;
  if (mine.state === "returned")
    return (
      <Alert variant="destructive" data-testid="request-returned">
        <AlertDescription className="break-words">
          {text.returnedBanner(mine.error || text.returnIt())}
        </AlertDescription>
      </Alert>
    );
  return (
    <span className="flex items-center gap-1.5 text-xs" data-testid="request-pending">
      <Badge variant="secondary">{text.pending()}</Badge>
      <Button
        size="xs"
        variant="ghost"
        onClick={() =>
          void withdrawApply(spaceId, mine.id)
            .then(() => client.invalidateQueries({ queryKey: applyRequestsKey(spaceId) }))
            .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
        }
      >
        {text.withdraw()}
      </Button>
    </span>
  );
}


export function isPendingRequest(record: { state: string }): boolean {
  return record.state === "pending_review";
}

export { applyRequestsPath };
