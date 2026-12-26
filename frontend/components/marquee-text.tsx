"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";









export function MarqueeText({ text, className }: { text: string; className?: string }) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    const inner = textRef.current;
    if (!container || !inner) return;
    const measure = () => {
      setDistance(Math.max(0, inner.scrollWidth - container.clientWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [text]);

  const overflow = distance > 1;

  return (
    <span
      ref={containerRef}
      className={cn("group/marquee inline-block min-w-0 overflow-hidden align-bottom", className)}
    >
      <span
        ref={textRef}
        style={
          overflow ? ({ "--marquee-distance": `${distance}` } as React.CSSProperties) : undefined
        }
        className={cn(
          "inline-block whitespace-nowrap",
          overflow &&
            "transition-transform duration-[2500ms] ease-linear group-hover/marquee:[transform:translateX(calc(var(--marquee-distance)*-1px))]",
        )}
      >
        {text}
      </span>
    </span>
  );
}
