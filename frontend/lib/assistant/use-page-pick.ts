"use client";

import { useEffect, useRef, useState } from "react";

import type { PickedElement } from "@/lib/data-app";

export type PickMode = "click" | "box";

export type Picks = {
  items: PickedElement[];
  nonce: number;

  bounds: { width: number; height: number };
};








export function usePagePick(resetKeys: unknown[]) {
  const area = useRef<HTMLDivElement>(null);
  const [picking, setPicking] = useState<PickMode | null>(null);
  const [picks, setPicks] = useState<Picks | null>(null);
  const end = () => {
    setPicking(null);
    setPicks(null);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(end, resetKeys);
  const active = picking !== null || picks !== null;
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && end();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
  const open = picks !== null;
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-slot="pick-popover"]'))
        return;
      setPicks(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);
  return {
    area,
    picking,
    picks,

    start: (mode: PickMode | null) => {
      setPicks(null);
      setPicking(mode);
    },

    onPicked: (items: PickedElement[]) =>
      setPicks((current) => ({
        items,
        nonce: (current?.nonce ?? 0) + 1,
        bounds: {
          width: area.current?.clientWidth ?? 0,
          height: area.current?.clientHeight ?? 0,
        },
      })),
    closePopover: () => setPicks(null),
    end,
  };
}
