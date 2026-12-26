"use client";

import { useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";






export function FileDropzone({
  accept,
  icon,
  title,
  hint,
  fileName,
  busy = false,
  disabled = false,
  label,
  onPick,
  className,
}: {
  accept: string;
  icon: ReactNode;
  title: ReactNode;
  hint?: ReactNode;

  fileName?: string;
  busy?: boolean;
  disabled?: boolean;

  label?: string;
  onPick: (file: File) => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const off = disabled || busy;
  return (
    <>
      <button
        type="button"
        aria-label={label}
        disabled={off}
        data-over={over || undefined}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!off) setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped && !off) onPick(dropped);
        }}
        className={cn(
          "border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/30 focus-visible:ring-ring/50 flex w-full flex-col items-center gap-2 rounded-md border border-dashed py-6 transition-colors outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-60",
          "data-over:border-primary data-over:bg-primary/5",
          className,
        )}
      >
        {busy ? (
          <Spinner />
        ) : (

          <motion.span
            className="text-muted-foreground [&_svg]:size-6"
            animate={{ y: over ? -4 : 0, scale: over ? 1.08 : 1 }}
            transition={{ type: "spring", duration: 0.25, bounce: 0.3 }}
          >
            {icon}
          </motion.span>
        )}
        <span className="max-w-full truncate px-3 text-sm">{fileName || title}</span>
        {hint ? <span className="text-muted-foreground px-3 text-xs">{hint}</span> : null}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen) onPick(chosen);
          e.target.value = "";
        }}
      />
    </>
  );
}
