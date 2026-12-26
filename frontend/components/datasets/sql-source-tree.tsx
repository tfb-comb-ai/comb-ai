"use client";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { ChevronRight, type Database } from "lucide-react";





export function Group({
  icon: Icon,
  title,
  hint,
  children,
  defaultOpen = false,
}: {
  icon: typeof Database;
  title: string;
  hint?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col">
      <button
        type="button"
        className="hover:bg-accent flex items-center gap-1.5 rounded px-1.5 py-1.5 text-left text-sm font-medium"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight
          className={"size-3.5 shrink-0 transition-transform " + (open ? "rotate-90" : "")}
        />
        <Icon className="text-muted-foreground size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{title}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-0.5 pb-1 pl-6">
          {hint && <p className="text-muted-foreground py-1 text-xs">{hint}</p>}
          {children}
        </div>
      )}
    </div>
  );
}
