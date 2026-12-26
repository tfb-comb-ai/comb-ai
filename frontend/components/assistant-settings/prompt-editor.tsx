"use client";

import { Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import type { PromptState } from "@/lib/assistant.gen";
import { charCount, diffLines } from "@/lib/assistant/line-diff";
import { t } from "@/lib/assistant/text";
import { cn } from "@/lib/utils";


export function DiffView({ before, after }: { before: string; after: string }) {
  const { locale: uiLocale } = useLocale();
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  if (lines.every((line) => line.kind === "same")) return null;
  return (
    <section
      aria-label={t.diffFromCurrent()}
      className="max-h-60 overflow-auto rounded-md border font-mono text-xs"
      data-slot="diff-view"
    >
      {lines.map((line, i) => (
        <div
          key={i}
          data-kind={line.kind}
          className={cn(
            "px-2 py-0.5 whitespace-pre-wrap",
            line.kind === "add" && "bg-primary/10",
            line.kind === "del" && "bg-destructive/10 text-muted-foreground line-through",
          )}
        >
          {line.kind === "add" ? "+ " : line.kind === "del" ? "- " : "  "}
          {line.text}
        </div>
      ))}
    </section>
  );
}





export function PromptEditor({
  state,
  requireNote,
  saving,
  onSave,
  label,
  example,
}: {
  state: PromptState;
  requireNote: boolean;
  saving: boolean;
  onSave: (body: string, note: string) => void;
  label: string;

  example?: string;
}) {
  const { locale: uiLocale } = useLocale();
  const [body, setBody] = useState(state.body);
  const [note, setNote] = useState("");
  useEffect(() => {
    setBody(state.body);
    setNote("");
  }, [state.version, state.body]);
  const count = charCount(body);
  const changed = body !== state.body;
  const over = count > state.limit;
  const canSave = changed && !over && !saving && (!requireNote || note.trim() !== "");
  return (
    <div className="space-y-2">
      <Textarea
        aria-label={label}
        rows={8}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <p
        className={cn("text-xs", over ? "text-destructive" : "text-muted-foreground")}
        data-slot="char-counter"
      >
        {t.charCounter(count, state.limit)}
      </p>
      {example && body.trim() === "" ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setBody(example)}>
          {t.insertExample()}
        </Button>
      ) : null}
      {changed ? <DiffView before={state.body} after={body} /> : null}
      {requireNote ? (
        <Input
          aria-label={t.changeNote()}
          placeholder={t.changeNotePlaceholder()}
          maxLength={200}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      ) : null}
      <Button type="button" disabled={!canSave} onClick={() => onSave(body, note.trim())}>
        <Save /> {t.saveAsNewVersion()}
      </Button>
    </div>
  );
}
