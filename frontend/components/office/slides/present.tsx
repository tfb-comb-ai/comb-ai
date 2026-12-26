"use client";

import { useEffect, useRef, useState } from "react";

import type { Deck } from "@/lib/office/vendor/what-iff/pptx/deck-model";
import { sl } from "@/lib/office/slides/text";

import { PX_PER_PT, SlideStatic } from "./slide-view";





export function Present({
  deck,
  start,
  onClose,
}: {
  deck: Deck;
  start: number;
  onClose: (index: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(start);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const indexRef = useRef(index);
  indexRef.current = index;
  const close = useRef(onClose);
  close.current = onClose;
  const last = deck.slides.length - 1;

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    node.focus();
    let wasFull = false;
    node.requestFullscreen?.().then(
      () => (wasFull = true),
      () => undefined,
    );
    const onFull = () => {
      if (wasFull && !document.fullscreenElement) close.current(indexRef.current);
    };
    const measure = () => setSize({ w: node.clientWidth, h: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      observer.disconnect();
      document.removeEventListener("fullscreenchange", onFull);
      if (document.fullscreenElement === node)
        void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const go = (delta: number) => setIndex((i) => Math.max(0, Math.min(last, i + delta)));
  const slide = deck.slides[index] ?? deck.slides[0]!;
  const scale = Math.min(
    size.w / (deck.size.width * PX_PER_PT),
    size.h / (deck.size.height * PX_PER_PT),
  );

  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={sl.presenting()}
      data-slot="slides-present"
      data-page={index + 1}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black outline-none"
      onKeyDown={(event) => {
        const key = event.key;
        if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(key)) go(1);
        else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(key)) go(-1);
        else if (key === "Home") setIndex(0);
        else if (key === "End") setIndex(last);
        else if (key === "Escape") onClose(index);
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={() => go(1)}
    >
      {scale > 0 ? (
        <div
          style={{
            width: deck.size.width * PX_PER_PT * scale,
            height: deck.size.height * PX_PER_PT * scale,
            overflow: "hidden",
          }}
        >
          <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}>
            <SlideStatic deck={deck} slide={slide} />
          </div>
        </div>
      ) : null}
      <div
        className="absolute right-3 bottom-2 text-xs text-white/60 tabular-nums"
        aria-live="polite"
      >
        {index + 1} / {deck.slides.length}
      </div>
    </div>
  );
}
