"use client";

import { useEffect, useMemo } from "react";

import { sanitizeSvg, svgDataUrl } from "@/lib/assistant/sanitize";


export function SvgView({
  code,
  onSvg,
  onError,
}: {
  code: string;
  onSvg?: (svg: string) => void;
  onError?: (message: string) => void;
}) {
  const clean = useMemo(() => sanitizeSvg(code), [code]);
  const url = useMemo(() => svgDataUrl(code), [code]);
  useEffect(() => {
    if (!url) onError?.("不是有效的 SVG");
    else onSvg?.(clean);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, clean]);
  if (!url) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" data-slot="assistant-svg" className="mx-auto max-h-96 max-w-full" />;
}
