"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useCallback, useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

interface Props {
  width: number;
  onWidth: (next: number) => void;
  min?: number;
  max?: number;

  direction?: 1 | -1;
  className?: string;
}








export function ResizeHandle({
  width,
  onWidth,
  min = 280,
  max = 720,
  direction = -1,
  className,
}: Props) {
  const { locale: uiLocale } = useLocale();

  const start = useRef<{ x: number; width: number } | null>(null);
  const initial = useRef(width);

  const onMove = useCallback(
    (event: PointerEvent) => {
      if (!start.current) return;
      const delta = (event.clientX - start.current.x) * direction;
      onWidth(Math.min(max, Math.max(min, start.current.width + delta)));
    },
    [direction, max, min, onWidth],
  );

  const onUp = useCallback(() => {
    start.current = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }, []);

  useEffect(() => {
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [onMove, onUp]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={translate("host:m_6af0a6aa391e")}
      title={translate("host:m_2c76f65a6751")}
      className={cn(
        "workspace-resizer hover:bg-primary/40 active:bg-primary/60 group relative z-10 w-1 shrink-0 cursor-col-resize bg-transparent transition-colors",
        className,
      )}
      onPointerDown={(event) => {
        event.preventDefault();
        start.current = { x: event.clientX, width };

        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onDoubleClick={() => onWidth(initial.current)}
    >

      <span className="absolute inset-y-0 -right-1.5 -left-1.5" />
    </div>
  );
}
