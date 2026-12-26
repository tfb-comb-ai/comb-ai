"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ResponsiveWorkspace({
  children,
  className,
  views = [
    { id: "resources", label: translate("host:m_daa6d02a55bc") },
    { id: "canvas", label: translate("host:m_3906276fd1bd") },
    { id: "inspector", label: translate("host:m_148d195e21b0") },
  ],
  initialView = "canvas",
  view: controlled,
  onViewChange,
  ref,
}: {
  children: React.ReactNode;

  ref?: React.Ref<HTMLDivElement>;
  className?: string;
  views?: { id: string; label: string }[];
  initialView?: string;

  view?: string;
  onViewChange?: (view: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [own, setOwn] = useState(initialView);
  const view = controlled ?? own;
  const setView = (next: string) => {
    setOwn(next);
    onViewChange?.(next);
  };
  return (
    <div
      ref={ref}
      className={cn("responsive-workspace flex min-h-0 min-w-0 flex-1 flex-col", className)}
      data-workspace-view={view}
    >
      <nav
        data-slot="workspace-toolbar"
        aria-label={translate("host:m_6888daf93311")}
        className="workspace-switcher bg-card flex shrink-0 gap-1 border-b p-2 lg:hidden"
      >
        {views.map((item) => (
          <Button
            key={item.id}
            variant={view === item.id ? "secondary" : "ghost"}
            aria-pressed={view === item.id}
            className="flex-1"
            onClick={() => setView(item.id)}
          >
            {localizedRecordField(item, "label", uiLocale)}
          </Button>
        ))}
      </nav>
      {children}
    </div>
  );
}
