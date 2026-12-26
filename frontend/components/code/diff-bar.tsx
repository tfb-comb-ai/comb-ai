"use client";

import { ChevronDown, ChevronUp, Columns2, Rows2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import type { DiffMode } from "@/lib/code-diff";
import type { DiffLayout } from "@/lib/diff-layout";
import { fv } from "@/lib/file-view-text";
import { t } from "@/lib/code-diff-text";
import type { ChunkNav } from "@/lib/use-chunk-nav";





export function DiffBar({
  mode,
  onMode,
  chunks,
  nav,
  liveAvailable,
  savedAvailable,
  isNew = false,
  layout,
  onLayout,
}: {
  mode: DiffMode;
  onMode: (mode: DiffMode) => void;
  chunks: number;

  nav: ChunkNav | null;

  liveAvailable: boolean;

  savedAvailable: boolean;

  isNew?: boolean;

  layout?: DiffLayout;
  onLayout?: (layout: DiffLayout) => void;
}) {
  useLocale();
  const options: { value: DiffMode; label: string; show: boolean }[] = [
    { value: "off", label: t.diffOff(), show: true },
    { value: "live", label: t.diffLive(), show: liveAvailable },
    { value: "saved", label: t.diffSaved(), show: savedAvailable },
  ];
  return (
    <div
      data-slot="diff-bar"
      className="flex min-h-8 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1 text-xs"
    >
      <span className="text-muted-foreground">{t.diffLabel()}</span>
      <div
        role="group"
        aria-label={t.diffLabel()}
        className="flex overflow-hidden rounded-md border"
      >
        {options
          .filter((option) => option.show)
          .map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={mode === option.value}
              data-mode={option.value}
              onClick={() => onMode(option.value)}
              className={`px-2 py-0.5 ${
                mode === option.value ? "bg-primary text-primary-foreground" : "hover:bg-muted"
              }`}
            >
              {option.label}
            </button>
          ))}
      </div>
      {isNew && mode !== "saved" ? (

        <span data-slot="diff-new" className="text-muted-foreground">
          {t.diffNew()}
        </span>
      ) : mode !== "off" ? (
        <>
          <span data-slot="diff-count" className={chunks ? "font-medium" : "text-muted-foreground"}>
            {chunks ? t.diffCount(chunks) : mode === "saved" ? t.diffSameSaved() : t.diffSame()}
          </span>
          {layout && onLayout ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              data-action="diff-layout"
              data-layout={layout}
              aria-label={layout === "split" ? fv.diffInline() : fv.diffSplit()}
              title={layout === "split" ? fv.diffInline() : fv.diffSplit()}
              onClick={() => onLayout(layout === "split" ? "inline" : "split")}
            >
              {layout === "split" ? <Rows2 /> : <Columns2 />}
            </Button>
          ) : null}
          {chunks > 0 ? (
            <>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t.diffPrev()}
                title={`${t.diffPrev()} (Shift+F7)`}
                disabled={!nav}
                onClick={() => nav?.prev()}
              >
                <ChevronUp />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t.diffNext()}
                title={`${t.diffNext()} (F7)`}
                disabled={!nav}
                onClick={() => nav?.next()}
              >
                <ChevronDown />
              </Button>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
