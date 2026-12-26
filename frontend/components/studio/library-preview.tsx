"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { LivePage } from "@/components/studio/page-preview";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { step, type LibraryItem } from "@/lib/page-gallery/library";
import { gt } from "@/lib/page-gallery/text";
import { cn } from "@/lib/utils";


export type PreviewEntry = {
  item: LibraryItem;
  html: string | null;
  swatches?: string[];
};

export const kindLabel = (kind: LibraryItem["kind"]) =>
  kind === "style" ? gt.kindStyle() : kind === "analysis" ? gt.kindAnalysis() : gt.kindComponent();
export const sourceLabel = (source: LibraryItem["source"]) =>
  source === "official" ? gt.official() : source === "mine" ? gt.mine() : gt.team();


const SWIPE = 60;









export function PreviewDialog({
  open,
  onOpenChange,
  entries,
  index,
  onIndex,
  mode,
  onUse,
  onClear,
  componentCount,
  extra,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entries: PreviewEntry[];
  index: number;
  onIndex: (index: number) => void;
  mode: "library" | "chooser";
  onUse: (entry: PreviewEntry) => void;

  onClear?: () => void;

  componentCount?: number;

  extra?: (entry: PreviewEntry) => ReactNode;
}) {
  useLocale();
  const entry = entries[Math.min(index, entries.length - 1)];
  const total = entries.length;
  const go = (delta: number) => onIndex(step(index, delta, total));
  const drag = useRef<number | null>(null);
  const chooser = mode === "chooser";
  return (
    <Dialog open={open && !!entry} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[min(92vh,1040px)] w-[min(96vw,1440px)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
        data-library-preview=""
        data-mode={mode}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            const target = event.target as HTMLElement;
            if (target.closest("input, textarea, [contenteditable]")) return;
            event.preventDefault();
            go(event.key === "ArrowLeft" ? -1 : 1);
          }
        }}
      >
        {entry ? (
          <>
            <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b py-3 pr-14 pl-5">
              <DialogTitle className="text-base font-semibold" data-slot="preview-title">
                {entry.item.name}
              </DialogTitle>
              <Badge variant="secondary">{kindLabel(entry.item.kind)}</Badge>
              <span className="text-muted-foreground text-sm">
                {sourceLabel(entry.item.source)}
              </span>
              <span className="bg-border h-4 w-px" aria-hidden />
              <DialogDescription className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
                {entry.item.description}
              </DialogDescription>
            </div>
            {chooser ? (
              <div className="text-muted-foreground flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b px-5 py-2 text-xs">
                <span className="flex items-center gap-1.5">
                  {gt.mode()}
                  <Badge variant="outline">{entry.item.dark ? gt.dark() : gt.light()}</Badge>
                </span>
                {entry.swatches?.length ? (
                  <span className="flex items-center gap-1.5">
                    {gt.palette()}
                    <span className="flex h-4 w-24 overflow-hidden rounded border">
                      {entry.swatches.map((color, i) => (
                        <i key={i} className="block flex-1" style={{ background: color }} />
                      ))}
                    </span>
                  </span>
                ) : null}
                {componentCount ? <span>{gt.componentCount(componentCount)}</span> : null}
                <span className="ml-auto tabular-nums" data-slot="preview-position">
                  {index + 1} / {total}
                </span>
              </div>
            ) : null}
            {extra ? extra(entry) : null}
            <div className="bg-muted/40 relative flex min-h-0 flex-1 flex-col p-3 sm:p-4">
              {entry.html ? (
                <LivePage
                  key={`${entry.item.kind}:${entry.item.id}`}
                  html={entry.html}
                  className="bg-background flex-1 overflow-hidden rounded-lg border shadow-xs"
                />
              ) : (
                <Skeleton className="flex-1 rounded-lg" />
              )}
              {chooser ? (

                <div
                  className="absolute inset-3 cursor-grab touch-pan-y active:cursor-grabbing sm:inset-4"
                  data-slot="preview-drag"
                  onPointerDown={(event) => {
                    drag.current = event.clientX;
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onPointerUp={(event) => {
                    const start = drag.current;
                    drag.current = null;
                    if (start === null) return;
                    const dx = event.clientX - start;
                    if (Math.abs(dx) >= SWIPE) go(dx > 0 ? -1 : 1);
                  }}
                  onPointerCancel={() => (drag.current = null)}
                />
              ) : null}
              {total > 1 ? (
                <>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="bg-background/90 absolute top-1/2 left-5 z-10 -translate-y-1/2 rounded-full shadow-sm backdrop-blur sm:left-6"
                    aria-label={gt.previous()}
                    title={gt.previous()}
                    data-slot="preview-prev"
                    onClick={() => go(-1)}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="bg-background/90 absolute top-1/2 right-5 z-10 -translate-y-1/2 rounded-full shadow-sm backdrop-blur sm:right-6"
                    aria-label={gt.next()}
                    title={gt.next()}
                    data-slot="preview-next"
                    onClick={() => go(1)}
                  >
                    <ChevronRight />
                  </Button>
                </>
              ) : null}
            </div>
            <div className="bg-muted/30 flex shrink-0 items-center gap-2 border-t px-5 py-3">
              <span className="text-muted-foreground text-xs">{gt.sampleData()}</span>
              {!chooser && total > 1 ? (
                <span
                  className="text-muted-foreground text-xs tabular-nums"
                  data-slot="preview-position"
                >
                  · {index + 1} / {total}
                </span>
              ) : null}
              <div className="ml-auto flex gap-2">
                {chooser ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={onClear}
                      data-slot="preview-clear"
                    >
                      {gt.noStyle()}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                      {translate("common:close")}
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  className={cn("min-w-20")}
                  data-slot="preview-use"
                  onClick={() => onUse(entry)}
                >
                  {chooser ? gt.useThisStyle() : gt.use()}
                </Button>
              </div>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
