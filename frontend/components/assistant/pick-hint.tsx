"use client";

import { Button } from "@/components/ui/button";
import { t } from "@/lib/assistant/text";
import { fv } from "@/lib/file-view-text";
import type { PickMode } from "@/lib/assistant/use-page-pick";





export function PickHint({
  picking,
  onMode,
  onCancel,
}: {
  picking: PickMode;
  onMode: (mode: PickMode) => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="bg-foreground/90 text-background animate-in fade-in slide-in-from-bottom-2 absolute bottom-4 left-1/2 z-10 flex max-w-[92%] -translate-x-1/2 items-center gap-1 rounded-xl py-1 pr-1 pl-3 text-sm shadow-lg duration-200"
      role="status"
      data-slot="pick-hint"

      title={picking === "box" ? t.pickHintBox() : `${t.pickHintClick()}\n${fv.pickKeys()}`}
    >
      <span className="truncate font-medium">{t.requestChangeHint()}</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="text-background/80 hover:bg-background/15 hover:text-background h-7 shrink-0 px-2"
        aria-pressed={picking === "box"}
        data-slot="pick-box-toggle"
        onClick={() => onMode(picking === "box" ? "click" : "box")}
      >
        {picking === "box" ? t.pickModule() : t.boxSelect()}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="text-background hover:bg-background/15 hover:text-background h-7 shrink-0 px-2 font-medium"
        data-slot="pick-cancel"
        onClick={onCancel}
      >
        {t.cancel()}
      </Button>
    </div>
  );
}
