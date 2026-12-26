"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

import { sanitizeSvg, svgDataUrl } from "@/lib/assistant/sanitize";






let queue: Promise<unknown> = Promise.resolve();
let counter = 0;

function renderMermaid(code: string, dark: boolean): Promise<string> {
  const run = async () => {
    const mermaid = (await import("mermaid")).default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "dark" : "default",
      suppressErrorRendering: true,
      flowchart: { htmlLabels: false },
      class: { htmlLabels: false },
      state: { htmlLabels: false },
    } as never);
    counter += 1;
    const { svg } = await mermaid.render(`assistant-mermaid-${counter}`, code);
    return sanitizeSvg(svg, { allowStyle: true });
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

export function MermaidView({
  code,
  onSvg,
  onError,
  height,
}: {
  code: string;

  onSvg?: (svg: string) => void;
  onError?: (message: string) => void;
  height?: number;
}) {
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setUrl(null);
    renderMermaid(code, dark).then(
      (svg) => {
        if (!alive) return;
        const dataUrl = svgDataUrl(svg, { allowStyle: true });
        if (!dataUrl) return onError?.("图里没有可显示的内容");
        setUrl(dataUrl);
        onSvg?.(svg);
      },
      (error: unknown) => {
        if (alive) onError?.(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      alive = false;
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, dark]);

  if (!url) return <div className="bg-muted/40 h-24 animate-pulse rounded-md" aria-hidden />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      data-slot="assistant-mermaid"
      className="mx-auto max-w-full"
      style={height ? { maxHeight: height } : undefined}
    />
  );
}
