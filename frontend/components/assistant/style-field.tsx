"use client";









import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { FieldOrigin, LockReason } from "@/lib/assistant/container-style";
import { ev } from "@/lib/assistant/edit-v2-text";
import {
  dragStep,
  keyStep,
  leadingNumber,
  normalize,
  type StepBounds,
} from "@/lib/assistant/scrub";
import { cn } from "@/lib/utils";


export type RowOrigin = FieldOrigin | "default";

export const lockText = (lock: LockReason): string =>
  ({
    script: ev.lockScript(),
    component: ev.lockComponent(),
    shadow: ev.lockShadow(),
    readonly: ev.lockReadonly(),
  })[lock];

const originText = (origin: RowOrigin): string | null =>
  origin === "inherited"
    ? ev.originInherited()
    : origin === "computed"
      ? ev.originComputed()
      : origin === "default"
        ? ev.originDefault()
        : null;


export type Scrub = { start: () => number | null; move: (value: number) => void; end: () => void };





export function StyleRow({
  id,
  label,
  origin,
  locked,
  onClear,
  warn,
  hint,
  scrub,
  bounds,
  name,
  children,
}: {
  id: string;
  label: string;
  origin: RowOrigin;
  locked?: LockReason;

  onClear?: () => void;
  warn?: string;
  hint?: string;

  scrub?: Scrub;
  bounds?: StepBounds;
  name?: string;
  children: ReactNode;
}) {
  const drag = useRef<{ x: number; value: number; pointer: number } | null>(null);
  const note = originText(origin);
  const labelEl = (
    <Label
      htmlFor={id}
      className={cn(
        "text-muted-foreground flex min-w-0 items-center gap-1 pt-2 text-xs select-none",
        scrub && !locked && "cursor-ew-resize",
      )}
      data-slot="style-label"
      title={locked ? lockText(locked) : scrub ? `${label} · ${ev.scrubHint()}` : label}
      onPointerDown={(event) => {
        if (!scrub || locked || event.button !== 0) return;
        const value = scrub.start();
        if (value === null) return;
        event.preventDefault();
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, value, pointer: event.pointerId };
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        if (!state || !scrub || event.pointerId !== state.pointer) return;
        scrub.move(dragStep(state.value, event.clientX - state.x, event, bounds ?? {}));
      }}
      onPointerUp={(event) => {
        if (!drag.current || event.pointerId !== drag.current.pointer) return;
        drag.current = null;
        scrub?.end();
      }}
      onPointerCancel={() => {
        drag.current = null;
        scrub?.end();
      }}
    >
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          origin === "set" && !locked ? "bg-primary" : "bg-transparent",
        )}
        data-origin={origin}
        aria-hidden
      />
      <span className="truncate">{label}</span>
      {note && !locked ? (
        <span className="text-muted-foreground/70 shrink-0 text-[10px]" data-slot="style-origin">
          {note}
        </span>
      ) : null}
    </Label>
  );
  return (
    <div
      className={cn(
        "grid grid-cols-[6.5rem_minmax(0,1fr)_1.25rem] items-start gap-1.5",
        locked && "opacity-50",
      )}
      data-field={name}
      data-origin={origin}
      data-locked={locked}
    >
      {locked ? (
        <Tooltip>
          <TooltipTrigger asChild>{labelEl}</TooltipTrigger>
          <TooltipContent>{lockText(locked)}</TooltipContent>
        </Tooltip>
      ) : (
        labelEl
      )}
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
      {origin === "set" && onClear && !locked ? (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground mt-2 flex size-5 items-center justify-center rounded"
          aria-label={ev.clearOne()}
          title={ev.clearOne()}
          data-action="style-clear"
          onClick={onClear}
        >
          <X className="size-3" />
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}






export function ScrubInput({
  id,
  value,
  origin,
  locked,
  bounds,
  unit,
  units,
  onCommit,
  scrubRef,
}: {
  id: string;
  value: string;
  origin: RowOrigin;
  locked?: boolean;
  bounds: StepBounds;

  unit?: string;
  units?: string[];
  onCommit: (value: string, final: boolean) => void;

  scrubRef?: React.MutableRefObject<Scrub | null>;
}) {
  const split = /^(-?\d*(?:\.\d+)?)\s*([a-z%]*)$/i.exec(value.trim());
  const ownUnit = split?.[2] && split[2] !== "px" ? split[2] : "";
  const shownUnit = ownUnit || unit || "";
  const number = split ? split[1]! : value;
  const [text, setText] = useState(number);
  const [unitNow, setUnitNow] = useState(shownUnit);
  const before = useRef(value);
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current) return;
    setText(number);
    setUnitNow(shownUnit);
    before.current = value;
  }, [number, shownUnit, value]);
  const withUnit = (raw: string, u = unitNow) =>
    raw.trim() === "" ? "" : u && u !== (units?.[0] ?? unit) ? `${raw}${u}` : raw;
  const write = (next: number, final: boolean) => {
    const out = String(next);
    setText(out);
    onCommit(withUnit(out), final);
  };

  useEffect(() => {
    if (!scrubRef) return;
    scrubRef.current = {
      start: () => (locked ? null : (leadingNumber(text) ?? bounds.min ?? 0)),
      move: (next) => write(next, false),
      end: () => onCommit(withUnit(text), true),
    };
  });
  const input = (
    <InputGroupInput
      id={id}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      value={text}
      disabled={locked}
      className={cn("text-xs tabular-nums", origin !== "set" && "text-muted-foreground")}
      data-slot="scrub-input"
      data-origin={origin}
      title={ev.scrubHint()}
      onFocus={() => {
        focused.current = true;
        before.current = withUnit(text);
      }}
      onBlur={() => {
        focused.current = false;
        if (withUnit(text) !== before.current || origin === "set") onCommit(withUnit(text), true);
      }}
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        const n = Number(raw);
        const inRange =
          raw.trim() !== "" &&
          Number.isFinite(n) &&
          (bounds.min === undefined || n >= bounds.min) &&
          (bounds.max === undefined || n <= bounds.max);
        if (inRange) onCommit(withUnit(raw), false);
      }}
      onWheel={(event) => {
        if (!focused.current || locked) return;
        event.preventDefault();
        const next = keyStep(
          text,
          {
            key: event.deltaY < 0 ? "ArrowUp" : "ArrowDown",
            shiftKey: event.shiftKey,
            altKey: event.altKey,
          },
          bounds,
        );
        if (next !== null) write(next, false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          const n = Number(text);
          if (text.trim() !== "" && Number.isFinite(n)) write(normalize(n, bounds), true);
          else onCommit(withUnit(text), true);
          return;
        }
        if (event.key === "Escape") {

          event.stopPropagation();
          const split2 = /^(-?\d*(?:\.\d+)?)/.exec(before.current);
          setText(split2?.[1] ?? before.current);
          onCommit(before.current, false);
          return;
        }
        const next = keyStep(text, event, bounds);
        if (next === null) return;
        event.preventDefault();
        write(next, false);
      }}
    />
  );
  return (
    <InputGroup className="h-8" data-disabled={locked || undefined}>
      {input}
      {units && units.length > 1 ? (
        <InputGroupAddon align="inline-end" className="pr-1">
          <Select
            value={unitNow || units[0]}
            disabled={locked}
            onValueChange={(next) => {
              setUnitNow(next);
              onCommit(withUnit(text, next), true);
            }}
          >
            <SelectTrigger
              size="sm"
              className="h-6 min-w-0 gap-0.5 border-0 px-1 text-xs shadow-none"
              aria-label={ev.unit()}
              data-slot="unit-select"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {units.map((item) => (
                <SelectItem key={item} value={item} className="text-xs">
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </InputGroupAddon>
      ) : shownUnit ? (
        <InputGroupAddon align="inline-end">
          <InputGroupText className="text-xs">{shownUnit}</InputGroupText>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}
