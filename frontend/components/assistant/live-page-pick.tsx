"use client";

import { MousePointerClick } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { CardSource } from "@/components/assistant/card-source";
import { PickHint } from "@/components/assistant/pick-hint";
import { PickPopover, type PickAction } from "@/components/assistant/pick-popover";
import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { Button } from "@/components/ui/button";
import { useAskAiAvailable } from "@/lib/assistant/ask-ai-actions";
import { entriesOf, recordQuery, requestsOf, type CardQueries } from "@/lib/assistant/card-queries";
import { pageBlock, pageForCopy, requestChange } from "@/lib/assistant/page-copy";
import { t } from "@/lib/assistant/text";
import { usePagePick } from "@/lib/assistant/use-page-pick";
import { readRef } from "@/lib/code-apply";
import { fetchResource, useApplyStateIn } from "@/lib/code-change";

type Block = ReturnType<typeof pageBlock> | "pending" | "missing";

const blockText = (block: Exclude<Block, null | "empty">): string =>
  block === "multi"
    ? t.pageBlockMulti()
    : block === "long"
      ? t.pageBlockLong()
      : block === "pending"
        ? t.pageBlockPending()
        : t.pageBlockMissing();














export function LivePagePick({
  html,
  reportId,
  canExport,
  canEdit,
  page,
  multiFile = false,
  pending = false,
  copyId,
  onOpenCopy,
}: {
  html: string;

  reportId: string;
  canExport?: boolean;

  canEdit?: boolean;

  page: { spaceId: string; code: string; name: string };
  multiFile?: boolean;

  pending?: boolean;

  copyId?: string;
  onOpenCopy?: (id: string) => void;
}) {
  const available = useAskAiAvailable();
  const apply = useApplyStateIn(available ? page.spaceId : null);

  const pick = usePagePick([html]);
  const [cardQueries, setCardQueries] = useState<CardQueries>({});
  const [source, setSource] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    setCardQueries((state) => (Object.keys(state).length ? {} : state));
    setSource(null);
  }, [html]);

  const block: Block = pending ? "pending" : pageBlock(html, multiFile);
  const start = () => {
    if (copyId && onOpenCopy) {
      onOpenCopy(copyId);
      toast.info(t.copyExists());
      return;
    }
    pick.start(pick.picking ? null : "click");
  };

  const submit = async (action: PickAction) => {
    pick.end();
    try {
      const ref = readRef(apply.state, apply.draftId, "dataapp", page.code);
      const fresh = await pageForCopy(page, ref, fetchResource);
      if ("block" in fresh) {
        toast.error(blockText(fresh.block));
        return;
      }
      requestChange(
        { kind: "dataapp", id: reportId, label: page.name.slice(0, 200) },
        { page: fresh.page, ...action },
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  if (!available || block === "empty")
    return (
      <DataAppViewer html={html} reportId={reportId} canExport={canExport} canEdit={canEdit} />
    );
  return (
    <div className="flex min-h-0 flex-1">
      <div
        ref={pick.area}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        data-slot="live-page"
      >
        <DataAppViewer
          html={html}
          reportId={reportId}
          canExport={canExport}
          canEdit={canEdit}
          picking={pick.picking}
          onPicked={pick.onPicked}
          onPickEnd={pick.end}
          onQuery={(event) => setCardQueries((state) => recordQuery(state, event))}
        />
        <div className="bg-background/95 absolute top-3 right-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full border p-1 shadow-md backdrop-blur">


          <Button
            type="button"
            size="sm"
            variant={pick.picking ? "default" : "outline"}
            className={`h-7 shrink-0 rounded-full px-3 text-xs font-medium ${
              pick.picking ? "" : block ? "text-muted-foreground" : "border-primary/50 text-primary"
            }`}
            aria-pressed={pick.picking !== null}
            aria-disabled={block !== null || undefined}
            title={block ? blockText(block) : t.pickHintClick()}
            data-tool="pick"
            data-blocked={block ?? undefined}
            onClick={() => (block ? toast.info(blockText(block)) : start())}
          >
            <MousePointerClick className="size-3.5" />
            {t.requestChange()}
          </Button>
          {block ? (
            <span
              className="text-muted-foreground truncate pr-2 text-xs"
              title={blockText(block)}
              data-slot="pick-blocked"
            >
              {blockText(block)}
            </span>
          ) : null}
        </div>
        {pick.picking && !pick.picks ? (
          <PickHint picking={pick.picking} onMode={pick.start} onCancel={pick.end} />
        ) : null}
        {pick.picks ? (
          <PickPopover
            key={pick.picks.nonce}
            items={pick.picks.items}
            bounds={pick.picks.bounds}
            latestRequest={(card) => requestsOf(cardQueries, card).at(-1)}
            onSource={setSource}
            onSubmit={(action) => void submit(action)}
            onClose={pick.closePopover}
          />
        ) : null}
      </div>
      {source ? (
        <CardSource
          card={source}
          entries={entriesOf(cardQueries, source.id)}
          onClose={() => setSource(null)}
        />
      ) : null}
    </div>
  );
}
