"use client";

import { useQuery } from "@tanstack/react-query";
import { ImageOff, Presentation, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useAssistantActions } from "@/components/assistant/assistant-context";
import { CARD, CARD_QUIET } from "@/components/assistant/card-shell";
import { Download } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchWithAuth } from "@/lib/api";
import { latestOf } from "@/lib/assistant/artifacts";
import { deckResultOf, findingsBySlide, type DeckThumb } from "@/lib/assistant/deck-card";
import { useArtifact } from "@/lib/assistant/hooks";
import type { UiPart } from "@/lib/assistant/tool-groups";
import { saveToDownloadCenter } from "@/lib/download-center";
import { fileDetail, officeContentOf, officeFile } from "@/lib/office/api";
import { ait } from "@/lib/office/ai/text";
import { MEDIA_TYPES } from "@/lib/office/formats";
import { ot } from "@/lib/office/text";
import { cn } from "@/lib/utils";





function useThumbSrc(url: string) {
  const blob = useQuery({
    queryKey: ["assistant", "deck-thumb", url],
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(url, { signal });
      if (!response.ok) throw new Error(String(response.status));
      return response.blob();
    },
    staleTime: Infinity,
    retry: false,
  });
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.data) return;
    const next = URL.createObjectURL(blob.data);
    setSrc(next);
    return () => URL.revokeObjectURL(next);
  }, [blob.data]);
  return { src, failed: blob.isError };
}

function Thumb({
  thumb,
  active,
  onOpen,
  refOf,
}: {
  thumb: DeckThumb;
  active: boolean;
  onOpen?: () => void;
  refOf: (el: HTMLButtonElement | null) => void;
}) {
  const { src, failed } = useThumbSrc(thumb.url);
  const label = ait.slideLabel(thumb.slide);
  return (
    <button
      type="button"
      ref={refOf}
      className={cn(
        "group focus-visible:ring-ring shrink-0 space-y-1 rounded-md text-left outline-none focus-visible:ring-2",
        !onOpen && "cursor-default",
      )}
      data-slot="deck-thumb"
      data-slide={thumb.slide}
      title={label}
      onClick={onOpen}
    >
      <div
        className={cn(
          "bg-muted flex aspect-video w-36 items-center justify-center overflow-hidden rounded-md border transition-shadow",
          active && "ring-2 ring-amber-500",
          onOpen && "group-hover:border-primary/50",
        )}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={label} className="size-full object-contain" />
        ) : failed ? (
          <ImageOff className="text-muted-foreground size-4" aria-hidden />
        ) : (
          <Skeleton className="size-full rounded-none" />
        )}
      </div>
      <span className="text-muted-foreground block text-center text-xs">{label}</span>
    </button>
  );
}






export function DeckCard({ part }: { part: UiPart }) {
  const result = deckResultOf(part.output);
  const { sessionId, openArtifact } = useAssistantActions();
  const artifactId = result?.created ? result.artifactId : null;
  const file = useArtifact(sessionId ?? null, artifactId);

  const gone = (file.error as { status?: number } | null)?.status === 404;
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const thumbRefs = useRef(new Map<number, HTMLButtonElement>());
  const clearTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(clearTimer.current), []);

  if (!result) return null;
  if (!result.created)
    return (
      <div className={cn(CARD, CARD_QUIET, "p-3")} data-slot="deck-card" data-created="false">
        <p className="flex items-start gap-1.5 text-sm">
          <Presentation className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="text-destructive">{ait.deckFailed(result.error)}</span>
        </p>
      </div>
    );

  const open = !gone && openArtifact ? () => openArtifact(result.artifactId) : undefined;
  const download = async () => {
    setBusy(true);
    try {
      const detail = await fileDetail(result.artifactId);
      const latest = latestOf(detail.versions);
      if (!latest) return;
      const bytes = await officeFile(result.artifactId, latest.version);
      const name = officeContentOf(latest.content)?.name ?? result.name;
      await saveToDownloadCenter(
        new Blob([bytes as BlobPart], { type: MEDIA_TYPES.pptx }),
        name,
        MEDIA_TYPES.pptx,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const jump = (slide: number) => {
    const el = thumbRefs.current.get(slide);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    setActive(slide);
    window.clearTimeout(clearTimer.current);
    clearTimer.current = window.setTimeout(() => setActive(null), 1600);
  };
  const groups = findingsBySlide(result.findings);
  const thumbSlides = new Set(result.thumbnails.map((t) => t.slide));

  return (
    <div
      className={cn(CARD, CARD_QUIET, "space-y-3 p-3")}
      data-slot="deck-card"
      data-created="true"
      data-rendered={result.rendered}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Presentation className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <span className="truncate" data-slot="deck-name">
              {result.name}
            </span>
          </p>
          <p className="text-muted-foreground text-xs">
            {ait.deckMeta(result.slides)}
            {gone ? <span data-slot="deck-file-gone"> · {ot.fileDeleted()}</span> : null}
          </p>
        </div>
        {gone ? null : (
          <div className="flex shrink-0 items-center gap-1.5">
            {open ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                data-action="deck-open"
                onClick={open}
              >
                {ait.openFile()}
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              data-action="deck-download"
              onClick={() => void download()}
            >
              <Download aria-hidden />
              {ait.deckDownload()}
            </Button>
          </div>
        )}
      </div>
      {result.thumbnails.length ? (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" data-slot="deck-thumbs">
          {result.thumbnails.map((thumb) => (
            <Thumb
              key={thumb.slide}
              thumb={thumb}
              active={active === thumb.slide}
              onOpen={open}
              refOf={(el) => {
                if (el) thumbRefs.current.set(thumb.slide, el);
                else thumbRefs.current.delete(thumb.slide);
              }}
            />
          ))}
        </div>
      ) : !result.rendered ? (
        <p className="text-muted-foreground text-xs" data-slot="deck-not-checked">
          {result.reason ? ait.deckNotCheckedWhy(result.reason) : ait.deckNotChecked()}
        </p>
      ) : null}
      {groups.length ? (
        <div
          className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300"
          data-slot="deck-findings"
        >
          <p className="flex items-center gap-1.5 font-medium">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            {ait.deckFindings()}
          </p>
          <ul className="space-y-0.5">
            {groups.flatMap((group) =>
              group.items.map((f, i) => {
                const where = group.slide ? ait.slideLabel(group.slide) : ait.deckWhole();
                const canJump = group.slide !== null && thumbSlides.has(group.slide);
                return (
                  <li
                    key={`${group.slide}-${i}`}
                    data-slide={group.slide ?? ""}
                    data-severity={f.severity}
                  >
                    {canJump ? (
                      <button
                        type="button"
                        className="font-medium underline-offset-2 hover:underline"
                        onClick={() => jump(group.slide!)}
                      >
                        {where}
                      </button>
                    ) : (
                      <span className="font-medium">{where}</span>
                    )}
                    {" · "}
                    {f.message}
                  </li>
                );
              }),
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
