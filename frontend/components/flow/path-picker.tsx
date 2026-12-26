"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { Braces, ListTree, Maximize2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ShapeEntry } from "@/lib/contracts.gen";
import { useNodeShape } from "@/lib/hooks";
import { checkPath } from "@/lib/json-path";
import { ExpressionDialog } from "@/components/flow/expression-dialog";
import { cn } from "@/lib/utils";


export type PathWant = "rows" | "value" | "flag";

const WANTED: Record<PathWant, { title: string; hint: string; kinds: string[] }> = {
  rows: {
    get title() {
      return translate("host:m_0483a985d19c");
    },


    get hint() {
      return translate("host:m_3feafcf7d118");
    },
    kinds: ["array"],
  },
  value: {
    get title() {
      return translate("host:m_0fb12b263de8");
    },
    get hint() {
      return translate("host:m_c75b2a56b6fd");
    },
    kinds: ["string", "number", "boolean"],
  },
  flag: {
    get title() {
      return translate("host:m_9c4a5e1ba265");
    },
    get hint() {
      return translate("host:m_5c683e4fe98e");
    },
    kinds: ["object", "array", "string", "number", "boolean"],
  },
};

const KIND_TEXT: Record<string, string> = {
  get object() {
    return translate("host:m_53f92c063963");
  },
  get array() {
    return translate("host:m_685bb17fdb2b");
  },
  get string() {
    return translate("host:m_dd81861811e5");
  },
  get number() {
    return translate("host:m_c16ec9274e9d");
  },
  get boolean() {
    return translate("host:m_ffff767f8d96");
  },
  get null() {
    return translate("host:m_2f8267a89ad5");
  },
};














export function PathPicker({
  workflowId,
  nodeId,
  want,
  onPick,
}: {
  workflowId: string | null;
  nodeId: string;
  want: PathWant;
  onPick: (path: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [open, setOpen] = useState(false);
  const query = useNodeShape(workflowId, nodeId, open);
  const shape: ShapeEntry[] = query.data?.shape ?? [];
  const spec = WANTED[want];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={translate("host:m_5c1fad43fec9")}
          title={translate("host:m_06497ee5a5af")}
          className="text-muted-foreground mt-0.5 size-7 shrink-0"
        >
          <ListTree className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <Command>
          <CommandInput placeholder={`${spec.title}…`} className="h-9" />
          <CommandList className="max-h-72">
            <CommandEmpty>
              {query.isLoading ? (
                translate("host:m_346ff60e6c7c")
              ) : shape.length === 0 ? (
                <span className="block px-1 text-left leading-relaxed">
                  {" "}
                  {translate("host:m_e8bd449440be")}{" "}
                  <Braces className="inline size-3 align-[-1px]" />{" "}
                  <b className="font-medium">{translate("host:m_8f2550f55d58")}</b>{" "}
                  {translate("host:m_87e774f8401e")}{" "}
                </span>
              ) : (
                translate("host:m_7e3b35557ca2")
              )}
            </CommandEmpty>
            {shape.map((entry) => {
              const wanted = spec.kinds.includes(entry.kind);
              return (
                <CommandItem
                  key={entry.path}

                  value={`${entry.path} ${entry.name}`}
                  onSelect={() => {
                    onPick(entry.path);
                    setOpen(false);
                  }}
                  className="gap-2"
                >
                  <span
                    className={cn("figure truncate text-xs", !wanted && "text-muted-foreground")}


                    style={{ paddingLeft: `${(entry.depth ?? 0) * 10}px` }}
                  >
                    {localizedRecordField(entry, "name", uiLocale)}
                  </span>
                  <span className="text-muted-foreground ml-auto shrink-0 text-[10px]">
                    {entry.kind === "array" ? (


                      <b className="text-foreground font-medium">
                        {entry.count} {translate("host:m_f004f1d84cf9")}
                      </b>
                    ) : (
                      <span className="figure">{entry.sample}</span>
                    )}
                    <span className="ml-1.5">{KIND_TEXT[entry.kind] ?? entry.kind}</span>
                  </span>
                </CommandItem>
              );
            })}
          </CommandList>
          <p className="text-muted-foreground border-t px-2.5 py-2 text-[11px] leading-relaxed">
            {spec.hint}
            {shape.length > 0 && query.data?.expired ? translate("host:m_a338a7d2f768") : ""}
          </p>
        </Command>
      </PopoverContent>
    </Popover>
  );
}







export function PathField({
  id,
  value,
  onChange,
  placeholder,
  workflowId,
  nodeId,
  want,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  workflowId: string | null;

  nodeId?: string;
  want: PathWant;
}) {
  const { locale: uiLocale } = useLocale();

  const problems = checkPath(value);
  const [wide, setWide] = useState(false);

  const shape = useNodeShape(workflowId, nodeId ?? null, wide).data?.shape ?? [];
  return (
    <>
      <div className="flex w-full items-start gap-1">
        <Input
          id={id}
          className="figure min-w-0 flex-1"
          placeholder={placeholder}
          value={value}
          aria-invalid={problems.some((p) => p.level === "error")}
          onChange={(e) => onChange(e.target.value)}
        />
        {nodeId ? (
          <PathPicker workflowId={workflowId} nodeId={nodeId} want={want} onPick={onChange} />
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={translate("host:m_857b73853b9e")}
          title={translate("host:m_dcdf9d09a942")}
          className="text-muted-foreground mt-0.5 size-7 shrink-0"
          onClick={() => setWide(true)}
        >
          <Maximize2 className="size-3.5" />
        </Button>
      </div>
      <ExpressionDialog
        open={wide}
        onOpenChange={setWide}
        title={WANTED[want].title}
        lang="jsonpath"
        value={value}
        onChange={onChange}
        shape={shape}
      />
      {problems.map((problem, index) => (
        <p
          key={index}
          className={cn(
            "text-[11px] leading-snug",
            problem.level === "error" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {problem.message}
        </p>
      ))}
    </>
  );
}
