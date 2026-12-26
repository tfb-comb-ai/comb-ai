import type { ComponentType } from "react";

import { cn } from "@/lib/utils";






export type FileType = "sheet" | "doc" | "slides" | "pdf" | "md";

const BY_EXTENSION: Record<string, FileType> = {
  xlsx: "sheet",
  xlsm: "sheet",
  xls: "sheet",
  csv: "sheet",
  tsv: "sheet",
  ods: "sheet",
  docx: "doc",
  doc: "doc",
  pptx: "slides",
  ppt: "slides",
  pdf: "pdf",
  md: "md",
  markdown: "md",
};

const LOOK: Record<FileType, { color: string; mark: string }> = {
  sheet: { color: "#107C41", mark: "X" },
  doc: { color: "#185ABD", mark: "W" },
  slides: { color: "#C43E1C", mark: "P" },
  pdf: { color: "#D93025", mark: "PDF" },
  md: { color: "#57606A", mark: "MD" },
};


export function fileTypeOf(name: string): FileType | null {
  const at = name.lastIndexOf(".");
  const ext = (at < 0 ? name : name.slice(at + 1)).toLowerCase();
  return BY_EXTENSION[ext] ?? null;
}

export function FileTypeIcon({
  name,
  fallback: Fallback,
  className,
}: {

  name: string;
  fallback?: ComponentType<{ className?: string }>;
  className?: string;
}) {
  const type = fileTypeOf(name);
  if (!type) return Fallback ? <Fallback className={cn("size-4 shrink-0", className)} /> : null;
  const { color, mark } = LOOK[type];
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("size-4 shrink-0", className)}
      aria-hidden
      data-file-type={type}
    >
      <path
        d="M8 1.5h8l5.5 5.5v14a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 21V3A1.5 1.5 0 0 1 8 1.5z"
        className="fill-background stroke-muted-foreground/60"
        strokeWidth="1"
      />
      <path d="M16 1.5V7h5.5" fill="none" className="stroke-muted-foreground/60" strokeWidth="1" />
      <rect x="1" y="9.5" width={mark.length > 1 ? 15 : 12} height="11" rx="2" fill={color} />
      <text
        x={mark.length > 1 ? 8.5 : 7}
        y={mark.length > 2 ? 17 : 17.6}
        textAnchor="middle"
        fontSize={mark.length > 2 ? 5.4 : mark.length > 1 ? 6.6 : 8.5}
        fontWeight="700"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        fill="#fff"
      >
        {mark}
      </text>
    </svg>
  );
}
