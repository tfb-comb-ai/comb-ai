"use client";

import type * as Pdfjs from "pdfjs-dist";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { SelectionBar, useSelectionBar } from "@/components/assistant/selection-bar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PDF_ASSETS, loadPdfjs } from "@/lib/assistant/attachments/pdf";
import { sbt } from "@/lib/assistant/selection-text";
import { fv } from "@/lib/file-view-text";







export function PdfView({ load, name = "" }: { load: () => Promise<Blob>; name?: string }) {
  const [doc, setDoc] = useState<Pdfjs.PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const lib = useRef<typeof Pdfjs | null>(null);
  const bar = useSelectionBar(
    box,
    () => {
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? "";
      if (!text || !selection?.anchorNode || !layer.current?.contains(selection.anchorNode))
        return null;
      return { items: [], text, quote: { text, from: sbt.quoteFrom(name, page) } };
    },
    ({ moved, clicks }) => moved || clicks >= 2,
  );

  useEffect(() => {
    let alive = true;
    let task: Pdfjs.PDFDocumentLoadingTask | null = null;
    void (async () => {
      try {
        const [pdfjs, blob] = await Promise.all([loadPdfjs(), load()]);
        lib.current = pdfjs;
        task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), ...PDF_ASSETS });
        const opened = await task.promise;
        if (alive) setDoc(opened);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
      void task?.destroy();
    };
  }, [load]);

  useEffect(() => {
    if (!doc || !canvas.current) return;
    let cancelled = false;
    let render: Pdfjs.RenderTask | null = null;
    void doc.getPage(page).then((p) => {
      if (cancelled || !canvas.current) return;
      const width = (box.current?.clientWidth ?? 800) - 32;
      const base = p.getViewport({ scale: 1 });
      const scale = Math.max(0.25, (width / base.width) * zoom) * (window.devicePixelRatio || 1);
      const viewport = p.getViewport({ scale });
      const c = canvas.current;
      c.width = Math.ceil(viewport.width);
      c.height = Math.ceil(viewport.height);
      c.style.width = `${Math.ceil(viewport.width / (window.devicePixelRatio || 1))}px`;
      render = p.render({ canvas: c, viewport });
      render.promise.catch(() => undefined);

      const host = layer.current;
      if (host && lib.current) {
        const css = scale / (window.devicePixelRatio || 1);
        const textViewport = p.getViewport({ scale: css });
        host.replaceChildren();
        host.style.width = `${Math.ceil(textViewport.width)}px`;
        host.style.height = `${Math.ceil(textViewport.height)}px`;
        host.style.setProperty("--total-scale-factor", String(css));
        void new lib.current.TextLayer({
          textContentSource: p.streamTextContent(),
          container: host,
          viewport: textViewport,
        })
          .render()
          .catch(() => undefined);
      }
    });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [doc, page, zoom]);

  if (error) return <p className="text-destructive p-6 text-sm">{fv.pdfFailed(error)}</p>;
  if (!doc) return <Skeleton className="m-4 h-96" />;
  return (
    <div className="flex h-full min-h-0 flex-col" data-slot="pdf-view">
      <div className="text-muted-foreground flex items-center gap-1 border-b px-2 py-1 text-xs">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={fv.prevPage()}
          disabled={page <= 1}
          onClick={() => setPage((n) => n - 1)}
        >
          <ChevronLeft className="size-3.5" />
        </Button>
        <span data-slot="pdf-page">{fv.pageOf(page, doc.numPages)}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={fv.nextPage()}
          disabled={page >= doc.numPages}
          onClick={() => setPage((n) => n + 1)}
        >
          <ChevronRight className="size-3.5" />
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={fv.zoomOut()}
          onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
        >
          <ZoomOut className="size-3.5" />
        </Button>
        <span>{Math.round(zoom * 100)}%</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={fv.zoomIn()}
          onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
        >
          <ZoomIn className="size-3.5" />
        </Button>
      </div>
      <div ref={box} className="bg-muted/30 min-h-0 flex-1 overflow-auto p-4">
        <div className="relative mx-auto w-fit shadow">
          <canvas ref={canvas} className="block" />
          <div ref={layer} className="pdf-text-layer" data-slot="pdf-text-layer" />
        </div>
        {bar.selection ? (
          <SelectionBar selection={bar.selection} editable={false} onClose={bar.close} />
        ) : null}
      </div>
    </div>
  );
}
