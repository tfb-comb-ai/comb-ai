"use client";





import { Crosshair, Send, Trash2, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { ev } from "@/lib/assistant/edit-v2-text";
import { MAX_NOTES, NOTE_TEXT_MAX, notesReady, type PageNote } from "@/lib/assistant/page-notes";
import { elementLabel } from "@/lib/assistant/picked";
import { t } from "@/lib/assistant/text";


type NoteLook = { label: string; text?: string; title?: string };
const pageLook = (note: PageNote): NoteLook => ({
  label: elementLabel(note.element),
  text: note.element.text,
  title: note.element.selector ?? note.element.path,
});

export function NotesPanel<N extends { id: number; text: string } = PageNote>({
  notes,
  canSend,
  shots,
  onShots,
  onText,
  onRemove,
  onClear,
  onSend,
  onClose,
  look = pageLook as unknown as (note: N) => NoteLook,
  onLocate,
  hint,
}: {
  notes: N[];

  look?: (note: N) => NoteLook;

  onLocate?: (note: N) => void;

  hint?: string;

  canSend: boolean;

  shots?: boolean;

  onShots?: (on: boolean) => void;
  onText: (id: number, text: string) => void;
  onRemove: (id: number) => void;
  onClear: () => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const ready = notesReady(notes);
  return (
    <aside
      className="bg-background flex min-h-0 w-[20rem] max-w-[60%] shrink-0 flex-col border-l"
      aria-label={ev.notes()}
      data-slot="notes-panel"
    >
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">
          {ev.notes()}
          <span className="text-muted-foreground ml-1.5 text-xs tabular-nums">
            {notes.length}/{MAX_NOTES}
          </span>
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t.close()}
          title={t.close()}
          data-action="notes-close"
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <p className="text-muted-foreground border-b px-3 py-2 text-xs leading-snug">
        {hint ?? ev.notesHint()}
      </p>
      <ol className="min-h-0 flex-1 space-y-2 overflow-auto p-3" data-slot="notes-list">
        {notes.length === 0 ? (
          <li className="text-muted-foreground text-sm">{ev.notesEmpty()}</li>
        ) : (
          notes.map((note, index) => {
            const shown = look(note);
            return (
              <li
                key={note.id}
                className="space-y-1.5 rounded-md border p-2"
                data-slot="note"
                data-note={index + 1}
              >
                <div className="flex items-center gap-1.5">
                  <Badge className="h-5 min-w-5 justify-center rounded-full bg-orange-500 px-1.5 text-[11px] text-white tabular-nums hover:bg-orange-500">
                    {index + 1}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium" title={shown.title}>
                    {shown.label}
                    {shown.text ? (
                      <span className="text-muted-foreground ml-1 font-normal">
                        {shown.text.slice(0, 40)}
                      </span>
                    ) : null}
                  </span>
                  {onLocate ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-6"
                      aria-label={ev.noteLocate()}
                      title={ev.noteLocate()}
                      data-action="note-locate"
                      onClick={() => onLocate(note)}
                    >
                      <Crosshair className="size-3.5" />
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    aria-label={ev.noteRemove()}
                    title={ev.noteRemove()}
                    data-action="note-remove"
                    onClick={() => onRemove(note.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
                <Textarea
                  rows={2}
                  value={note.text}
                  maxLength={NOTE_TEXT_MAX}
                  placeholder={ev.notePlaceholder()}
                  className="min-h-12 resize-y py-1.5 text-xs"
                  data-slot="note-text"
                  onChange={(event) => onText(note.id, event.target.value)}
                />
              </li>
            );
          })
        )}
      </ol>
      <footer className="space-y-2 border-t px-3 py-2">
        {onShots ? (
          <label
            className="text-muted-foreground flex items-center gap-1.5 text-xs"
            title={ev.shotFonts()}
            data-slot="notes-shots"
          >
            <Checkbox checked={!!shots} onCheckedChange={(value) => onShots(value === true)} />
            {ev.notesAttachShots()}
          </label>
        ) : null}
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!notes.length}
            data-action="notes-clear"
            onClick={onClear}
          >
            {ev.notesClear()}
          </Button>
          <span className="flex-1" />
          <Button
            type="button"
            size="sm"
            disabled={!ready || !canSend}
            title={!canSend ? t.stillGenerating() : ready ? undefined : ev.notesNeedText()}
            data-action="notes-send"
            onClick={onSend}
          >
            <Send data-icon="inline-start" />
            {ev.notesSend()}
          </Button>
        </div>
      </footer>
    </aside>
  );
}
