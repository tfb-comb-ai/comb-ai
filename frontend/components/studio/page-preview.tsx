"use client";

import { useEffect, useRef, useState } from "react";

import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { Skeleton } from "@/components/ui/skeleton";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { sampleAnswer } from "@/lib/page-gallery/sample-data";
import { cn } from "@/lib/utils";


const runSample = async (request: NativeQueryRequest) => sampleAnswer(request);





export function LivePage({ html, className }: { html: string; className?: string }) {
  return (
    <div className={cn("flex min-h-0 flex-col", className)} data-slot="live-page">
      <DataAppViewer html={html} runQuery={runSample} sources={[]} />
    </div>
  );
}


const VIEW_W = 1280;
const VIEW_H = 800;





export function PageThumb({
  html,
  className,
  viewport = [VIEW_W, VIEW_H],
}: {
  html: string;
  className?: string;

  viewport?: [number, number];
}) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "300px 0px",
    });
    const sized = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    seen.observe(el);
    sized.observe(el);
    return () => {
      seen.disconnect();
      sized.disconnect();
    };
  }, []);
  const [vw, vh] = viewport;
  const scale = width / vw;
  return (
    <div
      ref={box}
      className={cn("bg-muted relative aspect-[16/10] overflow-hidden", className)}
      data-slot="page-thumb"
    >
      {visible && width > 0 ? (
        <div
          inert
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 flex origin-top-left flex-col"
          style={{ width: vw, height: vh, transform: `scale(${scale})` }}
        >
          <DataAppViewer html={html} runQuery={runSample} sources={[]} />
        </div>
      ) : (
        <Skeleton className="absolute inset-0 rounded-none" />
      )}
    </div>
  );
}
