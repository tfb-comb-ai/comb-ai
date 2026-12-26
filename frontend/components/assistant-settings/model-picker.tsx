"use client";

import { ChevronsUpDown } from "lucide-react";
import { useState } from "react";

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
import { translate } from "@/i18n/runtime";
import type { AiModelMetadata } from "@/lib/contracts.gen";

export function ModelPicker({
  models,
  value,
  loading,
  onSelect,
}: {
  models: AiModelMetadata[];
  value: string;
  loading: boolean;
  onSelect: (model: AiModelMetadata) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id="model-name"
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={loading && models.length === 0}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">
            {value ||
              translate(loading ? "host:aiCatalog.loadingModels" : "host:aiCatalog.chooseModel")}
          </span>
          <ChevronsUpDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0">
        <Command>
          <CommandInput
            placeholder={translate("host:aiCatalog.searchModels")}
            aria-label={translate("host:aiCatalog.searchModels")}
          />
          <CommandList>
            <CommandEmpty>{translate("host:aiCatalog.noMatchingModels")}</CommandEmpty>
            <CommandGroup>
              {models.map((item) => (
                <CommandItem
                  key={item.model}
                  value={item.model}
                  keywords={[item.label ?? "", item.provider ?? ""]}
                  data-checked={item.model === value}
                  onSelect={() => {
                    onSelect(item);
                    setOpen(false);
                  }}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate">{item.model}</span>
                    <span className="text-muted-foreground truncate text-xs">
                      {item.provider || item.label}
                      {item.context_window ? ` · ${item.context_window.toLocaleString()}` : ""}
                    </span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
