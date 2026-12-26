"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { Check } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

export type VersionRow = {
  id: string;
  label: string;

  time?: string;
  isCurrent?: boolean;
};






export function VersionRows({
  rows,
  onSelect,
  empty = translate("host:m_f0768f7d3c0d"),
  height = "h-72",
}: {
  rows: VersionRow[];
  onSelect: (id: string) => void;
  empty?: string;
  height?: string;
}) {
  const { locale: uiLocale } = useLocale();

  if (!rows.length) {
    return <p className="text-muted-foreground p-3 text-sm">{empty}</p>;
  }
  return (
    <ScrollArea className={height}>
      <div className="flex flex-col p-1">
        {rows.map((row, index) => (
          <div key={row.id}>
            <button
              type="button"
              onClick={() => onSelect(row.id)}
              className={cn(
                "hover:bg-muted flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                row.isCurrent && "bg-muted font-medium",
              )}
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {row.isCurrent && <Check className="text-muted-foreground size-3.5 shrink-0" />}
                <span className="min-w-0 flex-1 truncate">
                  {localizedRecordField(row, "label", uiLocale)}
                </span>
              </span>
              {row.time && (
                <span className="text-muted-foreground shrink-0 text-[10px]">{row.time}</span>
              )}
            </button>
            {index < rows.length - 1 && <Separator className="my-1" />}
          </div>
        ))}
      </div>
    </ScrollArea>
  );
}









export function VersionSwitcherPopover({
  trigger,
  draft,
  rows,
  onSelect,
  align = "start",
  onOpenChange,
  empty,
}: {
  trigger: React.ReactNode;
  draft?: { label: string; time?: string };
  rows: VersionRow[];
  onSelect: (id: string) => void;
  align?: "start" | "center" | "end";

  onOpenChange?: (open: boolean) => void;
  empty?: string;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        onOpenChange?.(value);
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-72 p-0" align={align}>
        {draft && (
          <>
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-muted-foreground text-[10px]">
                  {translate("host:m_b5dc2b4dd6d3")}
                </p>
                <p className="truncate text-sm font-medium">
                  {localizedRecordField(draft, "label", uiLocale)}
                </p>
              </div>
              {draft.time && (
                <span className="text-muted-foreground shrink-0 text-[10px]">{draft.time}</span>
              )}
            </div>
            <Separator />
          </>
        )}
        <VersionRows
          rows={rows}
          empty={empty}
          onSelect={(id) => {
            setOpen(false);
            onSelect(id);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
