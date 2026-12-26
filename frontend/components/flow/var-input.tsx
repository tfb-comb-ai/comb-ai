"use client";

import { useRef } from "react";

import { VariablePicker } from "@/components/flow/variable-picker";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { VarGroup } from "@/lib/flow-vars";
import { cn } from "@/lib/utils";

interface Props {
  value: string;
  onChange: (next: string) => void;
  groups: VarGroup[];
  placeholder?: string;
  id?: string;
  className?: string;

  multiline?: boolean;
  rows?: number;







  grow?: boolean;
}







export function VarInput({
  value,
  onChange,
  groups,
  placeholder,
  id,
  className,
  multiline = false,
  rows = 4,
  grow = false,
}: Props) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  const insert = (snippet: string) => {
    const element = ref.current;
    const at = element?.selectionStart ?? value.length;
    const to = element?.selectionEnd ?? at;
    const next = value.slice(0, at) + snippet + value.slice(to);
    onChange(next);

    requestAnimationFrame(() => {
      element?.focus();
      const caret = at + snippet.length;
      element?.setSelectionRange(caret, caret);
    });
  };

  const shared = {
    id,
    ref,
    value,
    placeholder,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };

  return (


    <div className={cn("flex w-full items-start gap-1", multiline && "flex-col gap-1")}>
      {multiline ? (
        <>

          <Textarea {...shared} rows={rows} className={cn("figure w-full resize-y", className)} />
          <div className="flex w-full justify-end">
            <VariablePicker groups={groups} onPick={insert} />
          </div>
        </>
      ) : (
        <>
          {grow ? (
            <Textarea
              {...shared}
              rows={1}

              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, ""))}
              className={cn("figure min-h-8 min-w-0 flex-1 resize-none py-1.5 text-sm", className)}
            />
          ) : (
            <Input {...shared} className={cn("figure min-w-0 flex-1", className)} />
          )}
          <VariablePicker groups={groups} onPick={insert} className="mt-0.5" />
        </>
      )}
    </div>
  );
}
