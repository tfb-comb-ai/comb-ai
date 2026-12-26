"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Plus } from "@/components/icons/animated";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { DatasetSpec } from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";

interface DatasetPickerProps {
  datasets: DatasetSpec[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}







export function DatasetPicker({ datasets, selectedId, onSelect }: DatasetPickerProps) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="flex h-full w-56 shrink-0 flex-col border-r">
      <div className="border-b p-2">
        <Button
          variant={selectedId === null ? "default" : "outline"}
          size="sm"
          className="w-full justify-start"
          onClick={() => onSelect(null)}
        >
          <Plus /> {translate("host:m_968c76906449")}{" "}
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-0.5 p-2">
          {datasets.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => onSelect(d.id)}
              className={cn(
                "w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                d.id === selectedId
                  ? "bg-accent text-accent-foreground font-medium"
                  : "hover:bg-muted",
              )}
            >
              <div className="truncate">{localizedRecordField(d, "name", uiLocale)}</div>
              <div className="figure text-muted-foreground truncate text-[10px]">{d.id}</div>
            </button>
          ))}
          {datasets.length === 0 ? (
            <p className="text-muted-foreground px-2 py-4 text-xs">
              {translate("host:m_938c23acdb6c")}
            </p>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}
