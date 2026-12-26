"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";

import { modelsChanged } from "@/lightdash/adapter";
import { invalidateSpaceReports } from "@/lib/code-change";
import { t } from "@/lib/draft-text";
import { stageOf, usePublication } from "@/lib/publish";
import {
  settlePublication,
  useWatchedPublications,
  type WatchedPublication,
} from "@/lib/publish-watch";





export function PublicationWatcher() {
  const pending = useWatchedPublications().filter((item) => !item.failed);
  return (
    <>
      {pending.map((item) => (
        <Watch key={item.changeId} item={item} />
      ))}
    </>
  );
}

const clip = (value: string) => (value.length > 300 ? `${value.slice(0, 300)}…` : value);

function Watch({ item }: { item: WatchedPublication }) {
  const router = useRouter();
  const client = useQueryClient();
  const progress = usePublication(item.spaceId, item.changeId, true);
  const stage = progress.data ? stageOf(progress.data) : null;
  const kind = stage?.kind;
  const error = stage?.kind === "failed" ? stage.error : "";
  const hidden = stage?.kind === "failed" && !!stage.hidden;
  useEffect(() => {
    if (kind === "live") {

      void invalidateSpaceReports(client, item.spaceId);

      modelsChanged();
      toast.success(t.publishedLive(item.title));
      settlePublication(item.changeId);
    } else if (kind === "failed") {

      const reason = hidden ? t.stageFailedHidden() : clip(error) || t.stageFailedNoReason();
      toast.error(t.publishFailed(item.title), {
        description: reason,
        duration: 15_000,
        action: { label: t.goFix(), onClick: () => router.push(item.href) },
      });
      settlePublication(item.changeId, reason);
    }
  }, [kind, error, hidden, item, router, client]);
  return null;
}
