"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { Braces, KeyRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NODE_ICONS } from "@/lib/flow-types";
import type { VarGroup } from "@/lib/flow-vars";
import { cn } from "@/lib/utils";

interface Props {
  groups: VarGroup[];
  onPick: (ref: string) => void;
  className?: string;
}








export function VariablePicker({ groups, onPick, className }: Props) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(false);
  const empty = groups.every((g) => g.items.length === 0);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={translate("host:m_f2326a33d384")}
          title={translate("host:m_a61634573987")}
          className={cn("text-muted-foreground size-7 shrink-0", className)}
        >
          <Braces className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <Command>
          <CommandInput placeholder={translate("host:m_aa88950b4f09")} className="h-9" />
          <CommandList className="max-h-72">
            <CommandEmpty>
              {empty ? translate("host:m_7c9777897643") : translate("host:m_84176bd43838")}
            </CommandEmpty>
            {groups.map((group) => {
              const Icon =
                group.kind === "item" || group.kind === "var"
                  ? Braces
                  : group.kind === "secret"
                    ? KeyRound
                    : NODE_ICONS[group.kind];
              return (
                <CommandGroup key={`${group.kind}:${group.name}`} heading={group.label}>
                  {group.items.map((item) => (
                    <CommandItem
                      key={item.ref}
                      value={`${group.label} ${item.name} ${item.ref}`}
                      onSelect={() => {
                        onPick(item.ref);
                        setOpen(false);
                      }}
                    >
                      <Icon className="text-muted-foreground size-3.5 shrink-0" />
                      <span className="figure truncate text-xs">
                        {localizedRecordField(item, "name", uiLocale)}
                      </span>
                      <span className="text-muted-foreground ml-auto shrink-0 text-[10px]">
                        {item.type}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
