"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { X } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { useState } from "react";

import { VariablePicker } from "@/components/flow/variable-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { VarGroup } from "@/lib/flow-vars";
import { parseKvText, textIssues, toKvText } from "@/lib/kv-text";

interface Props {
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;

  vars?: VarGroup[];
}











export function KeyValueEditor({ value, onChange, keyPlaceholder, valuePlaceholder, vars }: Props) {
  const { locale: uiLocale } = useLocale();

  const rows = Object.entries(value);





  const [draft, setDraft] = useState<{ text: string; source: Record<string, string> } | null>(null);



  const active = draft && draft.source === value ? draft : null;
  if (draft && !active) setDraft(null);

  const commit = (next: [string, string][]) => {
    const merged: Record<string, string> = {};
    for (const [k, v] of next) if (k) merged[k] = v;
    onChange(merged);
  };


  const blockers = textIssues(value);

  if (active) {
    const parsed = parseKvText(active.text);
    const bad = parsed.issues.filter((i) => i.fatal);
    return (
      <div className="space-y-1.5">
        <Textarea
          className="figure min-h-28 text-xs"
          spellCheck={false}
          aria-invalid={bad.length > 0}
          placeholder={translate("host:m_242a48324276")}
          value={active.text}
          onChange={(e) => {
            const next = parseKvText(e.target.value).value;

            setDraft({ text: e.target.value, source: next });
            onChange(next);
          }}
        />
        {parsed.issues.length > 0 ? (
          <ul className="space-y-0.5">
            {parsed.issues.map((issue, index) => (
              <li
                key={index}
                className={`text-[11px] leading-snug ${
                  issue.fatal ? "text-destructive" : "text-muted-foreground"
                }`}
              >
                {issue.line > 0 ? translate("host:m_42a932b4be21", { v0: issue.line }) : ""}
                {issue.message}
                {issue.fatal && issue.line > 0 ? translate("host:m_0c3cc3cda955") : ""}
              </li>
            ))}
          </ul>
        ) : null}

        <p className="text-muted-foreground text-[11px] leading-snug">
          {" "}
          {translate("host:m_4d26bc13c4df")} {Object.keys(parsed.value).length}{" "}
          {translate("host:m_f004f1d84cf9")} {vars ? translate("host:m_c274bfc015db") : ""}
        </p>
        <Button variant="outline" size="sm" onClick={() => setDraft(null)}>
          {" "}
          {translate("host:m_76b1b6d40340")}{" "}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {rows.map(([k, v], index) => (
        <div key={index} className="flex items-center gap-1.5">
          <Input
            className="figure h-8 flex-1"
            placeholder={keyPlaceholder ?? translate("host:m_aa066c5382a0")}
            value={k}
            onChange={(e) => {
              const next = [...rows] as [string, string][];
              next[index] = [e.target.value, v];
              commit(next);
            }}
          />
          <div className="flex flex-1 items-center gap-0.5">
            <Input
              className="figure h-8 flex-1"
              placeholder={valuePlaceholder ?? translate("host:m_cda1d55c5231")}
              value={v}
              onChange={(e) => {
                const next = [...rows] as [string, string][];
                next[index] = [k, e.target.value];
                commit(next);
              }}
            />
            {vars ? (
              <VariablePicker
                groups={vars}
                onPick={(ref) => {
                  const next = [...rows] as [string, string][];
                  next[index] = [k, v + ref];
                  commit(next);
                }}
              />
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-8 shrink-0"
            aria-label={translate("host:m_2f9daa828907")}
            onClick={() => commit(rows.filter((_, i) => i !== index) as [string, string][])}
          >
            <X />
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onChange({ ...value, [`param_${rows.length + 1}`]: "" })}
        >
          <Plus /> {translate("host:m_7a8a11ead507")}{" "}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          disabled={blockers.length > 0}
          title={blockers.length > 0 ? blockers[0].message : translate("host:m_6bb4e46d717b")}
          onClick={() => setDraft({ text: toKvText(value), source: value })}
        >
          {" "}
          {translate("host:m_f54195cf117f")}{" "}
        </Button>
      </div>
    </div>
  );
}
