"use client";





import { ChevronRight } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ScrubInput, type Scrub } from "@/components/assistant/style-field";
import { pe, styleVarLabel } from "@/lib/assistant/page-edit-text";
import { cn } from "@/lib/utils";


export function Section({
  title,
  defaultOpen = true,
  children,
  name,
  nested = false,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
  name: string;

  nested?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-section={name}
      className={nested ? "rounded-md border" : "border-b"}
    >
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className={cn(
            "hover:bg-muted/50 flex w-full items-center gap-1.5 text-left text-xs font-medium",
            nested ? "px-2 py-1.5" : "px-3 py-2",
          )}
        >
          <ChevronRight
            className={cn(
              "text-muted-foreground size-3.5 transition-transform",
              open && "rotate-90",
            )}
          />
          {title}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className={cn("space-y-2.5 pb-3", nested ? "px-2" : "px-3")}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}


export function Row({
  id,
  label,
  hint,
  warn,
  children,
  name,
}: {
  id: string;
  label: string;
  hint?: string;

  warn?: string;
  children: ReactNode;
  name?: string;
}) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-2" data-field={name}>
      <Label htmlFor={id} className="text-muted-foreground truncate pt-2 text-xs" title={label}>
        {label}
      </Label>
      <div className="min-w-0 space-y-1">
        {children}
        {warn ? (
          <p
            className="text-xs leading-snug text-amber-600 dark:text-amber-400"
            data-slot="field-warn"
          >
            {warn}
          </p>
        ) : hint ? (
          <p className="text-muted-foreground text-xs leading-snug">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}

export type Bounds = { min?: number; max?: number; step?: number; unit?: string };






export function NumberField({
  id,
  value,
  current,
  placeholder,
  bounds,
  units,
  disabled,
  onCommit,
  scrubRef,
}: {
  id: string;
  value: string;

  current?: string;
  placeholder?: string;
  bounds: Bounds;
  units?: string[];
  disabled?: boolean;
  onCommit: (value: string, final: boolean) => void;
  scrubRef?: React.MutableRefObject<Scrub | null>;
}) {
  const shown = value || current || placeholder || "";
  return (
    <ScrubInput
      id={id}
      value={shown}
      origin={value ? "set" : shown ? "computed" : "none"}
      locked={disabled}
      bounds={bounds}
      unit={bounds.unit}
      units={units}
      scrubRef={scrubRef}
      onCommit={onCommit}
    />
  );
}


export function TextField({
  id,
  value,
  placeholder,
  maxLength,
  onCommit,
}: {
  id: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input
      id={id}
      value={text}
      placeholder={placeholder}
      maxLength={maxLength}
      className="h-8 text-xs"
      onChange={(event) => {
        setText(event.target.value);
        onCommit(event.target.value);
      }}
    />
  );
}


const UNSET = "__unset__";

export function ChoiceField({
  id,
  value,
  options,
  unset,
  current,
  reset,
  disabled,
  onCommit,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  options: { value: string; label: string }[];

  unset?: string;




  current?: string;

  reset?: string;
  onCommit: (value: string) => void;
}) {
  const known = current !== undefined && current !== "";

  const extra = [value, known ? current : ""].filter(
    (item, index, all) =>
      item && all.indexOf(item) === index && !options.some((o) => o.value === item),
  );
  const all = [...options, ...extra.map((item) => ({ value: item, label: item }))];
  const shown = value !== "" ? value : known ? current : UNSET;
  return (
    <Select
      value={shown}
      disabled={disabled}
      onValueChange={(next) => onCommit(next === UNSET ? "" : next)}
    >
      <SelectTrigger
        id={id}
        className={cn("h-8 w-full text-xs", value === "" && known && "text-muted-foreground")}

        data-effective={value === "" && known ? "true" : undefined}
      >
        <SelectValue placeholder={unset} />
      </SelectTrigger>
      <SelectContent>
        {value !== "" && reset !== undefined ? (
          <SelectItem value={UNSET} data-slot="choice-reset">
            {reset}
          </SelectItem>
        ) : !known && unset !== undefined ? (
          <SelectItem value={UNSET}>{unset}</SelectItem>
        ) : null}
        {all.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function SwitchField({
  id,
  checked,
  onCommit,
}: {
  id: string;
  checked: boolean;
  onCommit: (value: boolean) => void;
}) {
  return (
    <div className="flex h-8 items-center">
      <Switch id={id} checked={checked} onCheckedChange={onCommit} />
    </div>
  );
}


export function FieldsField({
  id,
  value,
  members,
  onCommit,
}: {
  id: string;
  value: string;
  members: string[];
  onCommit: (value: string) => void;
}) {
  const picked = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const all = [...members, ...picked.filter((item) => !members.includes(item))];
  const toggle = (member: string, on: boolean) =>
    onCommit((on ? [...picked, member] : picked.filter((item) => item !== member)).join(","));
  return (
    <div id={id} className="max-h-40 space-y-1.5 overflow-auto rounded-md border p-2" role="group">
      {all.map((member) => (
        <label key={member} className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={picked.includes(member)}
            onCheckedChange={(on) => toggle(member, on === true)}
          />
          <span className="min-w-0 font-mono break-all">{member}</span>
        </label>
      ))}
    </div>
  );
}

export type StyleVar = { name: string; color: string };






const STANDARD_COLORS = [
  "#c00000",
  "#ff0000",
  "#ffc000",
  "#ffff00",
  "#92d050",
  "#00b050",
  "#00b0f0",
  "#0070c0",
  "#002060",
  "#7030a0",
];

export function ColorField({
  id,
  value,
  vars,
  placeholder,
  current,
  disabled,
  onCommit,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  vars: StyleVar[];
  placeholder?: string;

  current?: string;
  onCommit: (value: string) => void;
}) {
  const uid = useId();
  const [hex, setHex] = useState(/^#[0-9a-f]{6}$/i.test(value) ? value : "");
  useEffect(() => setHex(/^#[0-9a-f]{6}$/i.test(value) ? value : ""), [value]);
  const effective = value || current || "";
  const variable = /^var\((--sz-[a-z0-9-]+)\)$/.exec(effective)?.[1];
  const shown = variable ? vars.find((item) => item.name === variable)?.color : effective;
  return (
    <Popover>
      <PopoverTrigger asChild disabled={disabled}>
        <Button
          id={id}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal"
          data-slot="color-trigger"
        >
          <span
            className="size-4 shrink-0 rounded-sm border"
            style={{ background: shown && shown !== "transparent" ? shown : "transparent" }}
          />
          <span
            className={cn("min-w-0 truncate", !value && "text-muted-foreground")}
            data-slot="color-value"
          >
            {variable
              ? styleVarLabel(variable)
              : effective === "transparent"
                ? pe.transparent()
                : effective || placeholder || pe.unset()}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-3 p-3" data-slot="color-popover">
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-xs">{pe.styleVariables()}</p>
          <div className="grid grid-cols-8 gap-1.5">
            {vars.map((item) => (
              <button
                key={item.name}
                type="button"
                title={styleVarLabel(item.name)}
                aria-label={styleVarLabel(item.name)}
                data-var={item.name}
                className={cn(
                  "size-6 rounded-sm border",
                  variable === item.name && "ring-ring ring-2 ring-offset-1",
                )}
                style={{ background: item.color }}
                onClick={() => onCommit(`var(${item.name})`)}
              />
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-xs">{pe.standardColors()}</p>
          <div className="grid grid-cols-10 gap-1" data-slot="standard-colors">
            {STANDARD_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                title={color}
                aria-label={color}
                data-color={color}
                className={cn(
                  "size-5 rounded-sm border",
                  value.toLowerCase() === color && "ring-ring ring-2 ring-offset-1",
                )}
                style={{ background: color }}
                onClick={() => onCommit(color)}
              />
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={uid} className="text-muted-foreground text-xs font-normal">
            {pe.customColor()}
          </Label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label={pe.customColor()}
              className="h-8 w-10 shrink-0 cursor-pointer rounded-md border bg-transparent p-0.5"
              value={hex || "#000000"}
              onChange={(event) => onCommit(event.target.value)}
            />
            <Input
              id={uid}
              value={hex}
              placeholder="#RRGGBB"
              className="h-8 font-mono text-xs"
              onChange={(event) => {
                setHex(event.target.value);
                if (/^#[0-9a-fA-F]{6}$/.test(event.target.value)) onCommit(event.target.value);
              }}
            />
          </div>
        </div>
        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-full text-xs"
            onClick={() => onCommit("")}
          >
            {pe.clearValue()}
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
