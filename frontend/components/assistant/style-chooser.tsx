"use client";

import { Palette } from "lucide-react";
import { useState } from "react";

import { PreviewDialog } from "@/components/studio/library-preview";
import { useLocale } from "@/i18n/provider";
import { rank } from "@/lib/page-gallery/library";
import { useGalleryPrefs } from "@/lib/page-gallery/prefs";
import { gt } from "@/lib/page-gallery/text";
import { DEMO_COMPONENTS, useLibrary } from "@/lib/page-gallery/use-library";






export function StyleChooser({
  className,
  current,
  onPick,
}: {
  className: string;

  current: string | null;
  onPick: (tag: { id: string; name: string } | null) => void;
}) {
  useLocale();
  const lib = useLibrary({ gallery: false });
  const prefs = useGalleryPrefs();
  const entries = rank(
    lib.styles.map((e) => ({ ...e, id: e.item.id })),
    prefs,
  );
  const [index, setIndex] = useState<number | null>(null);
  const open = () => {
    const at = entries.findIndex((e) => e.item.id === (current ?? lib.picked));
    setIndex(Math.max(0, at));
  };
  if (!entries.length) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={gt.chooseStyle()}
        title={gt.chooseStyle()}
        data-slot="style-button"
        onClick={open}
      >
        <Palette className="size-4" aria-hidden />
        <span className="hidden @[34rem]/composer:inline">{gt.styleLabel()}</span>
      </button>
      {index !== null ? (
        <PreviewDialog
          open
          onOpenChange={(next) => !next && setIndex(null)}
          entries={entries}
          index={index}
          onIndex={setIndex}
          mode="chooser"
          componentCount={DEMO_COMPONENTS}
          onUse={(entry) => {
            onPick({ id: entry.item.id, name: entry.item.name });
            setIndex(null);
          }}
          onClear={() => {
            onPick(null);
            setIndex(null);
          }}
        />
      ) : null}
    </>
  );
}
