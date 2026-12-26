"use client";

import { ScrollArea } from "@/components/ui/scroll-area";


export function PanelShell({
  title,
  hint,
  actions,
  children,
}: {
  title: string;
  hint?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      data-slot="workspace-panel"
      data-panel-kind="resources"
      className="bg-card flex w-64 shrink-0 flex-col border-r"
    >
      <div
        data-slot="workspace-panel-header"
        className="flex h-10 shrink-0 items-center gap-2 border-b px-3"
      >
        <span className="text-sm font-medium">{title}</span>
        <div className="ml-auto flex items-center gap-1">{actions}</div>
      </div>
      {hint ? (
        <p className="text-muted-foreground border-b px-3 py-2 text-[11px] leading-snug">{hint}</p>
      ) : null}
      <ScrollArea className="min-h-0 flex-1">{children}</ScrollArea>
    </div>
  );
}
