"use client";

import { useState } from "react";
import { X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translate } from "@/i18n/runtime";
import {
  MAX_SYNONYM_LENGTH,
  MAX_SYNONYMS,
  normalizeSynonyms,
  splitSynonyms,
} from "@/lib/member-synonyms";





export function SynonymsInput({
  value,
  onChange,
  label,
  disabled,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  label: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const full = value.length >= MAX_SYNONYMS;
  const commit = (text: string) => {
    const parts = splitSynonyms(text);
    const next = normalizeSynonyms([...value, ...parts]);
    if (next.length !== value.length) onChange(next);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1" data-slot="synonyms-input">
      {value.map((word) => (
        <Badge key={word} variant="secondary" className="gap-0.5 pr-0.5">
          <span className="truncate">{word}</span>
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-4"
            aria-label={translate("host:m_8bef81d33e00", { v0: word })}
            disabled={disabled}
            onClick={() => onChange(value.filter((w) => w !== word))}
          >
            <X />
          </Button>
        </Badge>
      ))}
      <Input
        size="sm"
        className="h-7 min-w-32 flex-1 text-xs"
        aria-label={label}
        placeholder={
          full
            ? translate("host:m_eeedce388007", { v0: MAX_SYNONYMS })
            : translate("host:m_4335fb4485ae")
        }
        maxLength={MAX_SYNONYM_LENGTH * MAX_SYNONYMS}
        value={draft}
        disabled={disabled || full}
        onChange={(e) => {
          const text = e.target.value;
          if (/[,，、;；]/.test(text)) commit(text);
          else setDraft(text);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            commit(draft);
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => draft.trim() && commit(draft)}
      />
    </div>
  );
}
