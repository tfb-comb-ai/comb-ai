"use client";

import { ChevronRight } from "lucide-react";

import { translate } from "@/i18n/runtime";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { DatasetColumn, DatasetTableEntry } from "@/lib/contracts.gen";
import { storageText, type StorageMode } from "@/lib/table-mode";

export type StorageChoice = {

  storage_mode: StorageMode | null;
  grain: string[];
};






export function StorageStep({
  entry,
  options,
  columns,
  value,
  onChange,
}: {

  entry: DatasetTableEntry;
  options: StorageMode[];

  columns: DatasetColumn[];
  value: StorageChoice;
  onChange: (next: StorageChoice) => void;
}) {
  return (
    <section
      aria-label={translate("host:m_43295dd4b352")}
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto rounded-md border p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">{translate("host:m_43295dd4b352")}</h3>
        <p className="text-muted-foreground mt-1 text-xs">{translate("host:m_2665961228fc")}</p>
      </div>
      <div className="grid gap-2">
        <p className="text-xs font-medium">{translate("host:m_0326a778db0c")}</p>
        <RadioGroup
          value={value.storage_mode ?? ""}
          onValueChange={(mode) => onChange({ ...value, storage_mode: mode as StorageMode })}
          className="gap-3"
        >
          {options.map((mode) => {
            const text = storageText(entry, mode);
            return (
              <Label key={mode} className="flex items-start gap-2 font-normal">
                <RadioGroupItem value={mode} className="mt-0.5" />
                <span className="grid gap-0.5">
                  <span>{text.label}</span>
                  {text.hint ? (
                    <span className="text-muted-foreground text-xs">{text.hint}</span>
                  ) : null}
                </span>
              </Label>
            );
          })}
        </RadioGroup>
        {value.storage_mode === null ? (
          <p className="text-muted-foreground text-xs">{translate("host:m_1ce9f77352dd")}</p>
        ) : null}
      </div>
      <div className="grid gap-1.5">
        <p className="text-xs font-medium">{translate("host:m_6d46b803cf61")}</p>
        <div className="max-h-64 overflow-auto rounded-md border">
          <table className="w-full text-xs">
            <tbody>
              {columns.map((column) => (
                <tr key={column.column} className="border-b last:border-0">
                  <td className="px-2 py-1 font-mono">{column.column}</td>
                  <td className="text-muted-foreground px-2 py-1">{column.type}</td>
                  <td className="text-muted-foreground px-2 py-1">
                    {column.label || column.description}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <Collapsible defaultOpen={value.grain.length > 0}>
        <CollapsibleTrigger className="group text-muted-foreground flex items-center gap-1 text-xs">
          <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />
          {translate("host:m_d6e61888b078")} · {translate("host:m_a7fffa1f20ea")}
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-2 grid gap-1.5 pl-5">
          <p className="text-muted-foreground text-xs">{translate("host:m_4cc7469532a5")}</p>
          {columns.map((column) => (
            <Label key={column.column} className="flex items-center gap-2 text-xs font-normal">
              <Checkbox
                checked={value.grain.includes(column.column)}
                onCheckedChange={(checked) =>
                  onChange({
                    ...value,
                    grain:
                      checked === true
                        ? [...value.grain, column.column]
                        : value.grain.filter((key) => key !== column.column),
                  })
                }
              />
              <span className="font-mono">{column.column}</span>
            </Label>
          ))}
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
