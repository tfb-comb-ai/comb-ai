"use client";









import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquareText, MousePointerClick, PencilRuler, Save } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { EditPanel } from "@/components/assistant/edit-panel";
import { NotesPanel } from "@/components/assistant/notes-panel";
import { PickHint } from "@/components/assistant/pick-hint";
import { PickPopover, type PickAction } from "@/components/assistant/pick-popover";
import {
  DataAppViewer,
  type EditHooks,
  type PickBridge,
} from "@/components/explorers/data-app-viewer";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { ArtifactDetail } from "@/lib/assistant.gen";
import { addFilesToComposer, addToComposer } from "@/lib/assistant/composer-bus";
import { editTarget } from "@/lib/assistant/edit-target";
import { ev } from "@/lib/assistant/edit-v2-text";
import { pe } from "@/lib/assistant/page-edit-text";
import {
  addNotes,
  badgesOf,
  NOTE_CONTEXT_LIMIT,
  notesMessage,
  removeNote,
  updateNote,
  type PageNote,
} from "@/lib/assistant/page-notes";
import { ancestorsOf } from "@/lib/assistant/page-source";
import { elementItem, elementLabel } from "@/lib/assistant/picked";
import { readShotPref, saveShotPref, shotFile } from "@/lib/assistant/pick-shot";
import { styleVars } from "@/lib/assistant/style-vars";
import { usePageEdit } from "@/lib/assistant/use-page-edit";
import { usePagePick } from "@/lib/assistant/use-page-pick";
import { editableSrc, type PickedElement } from "@/lib/data-app";
import { fetchPageStatics, styleOf } from "@/lib/page-kit";
import { cn } from "@/lib/utils";

export function HtmlFilePreview({
  sessionId,
  attachment,
  html,
  onOpenArtifact,
}: {
  sessionId: string | null;
  attachment: { id: string; name: string };
  html: string;

  onOpenArtifact?: (id: string) => void;
}) {
  const client = useQueryClient();
  const pick = usePagePick([attachment.id]);
  const { area, picking, picks } = pick;
  const edit = usePageEdit({
    sessionId,
    artifactId: `attachment:${attachment.id}`,
    latest: { version: 0, content: html },
    local: true,
  });
  const pickBridge = useRef<PickBridge | null>(null);
  const [notes, setNotes] = useState<PageNote[]>([]);
  const [notesOpen, setNotesOpen] = useState(false);
  const [noteShots, setNoteShots] = useState(readShotPref);
  const noteId = useRef(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    pickBridge.current?.notes(badgesOf(notes));
  }, [notes]);
  const statics = useQuery({
    queryKey: ["page-statics"],
    queryFn: fetchPageStatics,
    staleTime: Infinity,
  }).data;
  const styleId = styleOf(
    html,
    (statics?.styles ?? []).map((item) => item.id),
  );
  const vars =
    useQuery({
      queryKey: ["page-style-vars", styleId],
      queryFn: async () => {
        const response = await fetch(`/page-kit/styles/${styleId}.css`);
        return response.ok ? styleVars(await response.text()) : [];
      },
      staleTime: Infinity,
      enabled: Boolean(statics?.styles.length),
    }).data ?? [];


  const asItem = (element: PickedElement) => {
    const item = elementItem({ id: attachment.id, version: 1 }, element);

    return {
      ...item,
      label: `${attachment.name} · ${elementLabel(element)}`.slice(0, 200),
      element: item.element ? { ...item.element, attachment: true } : item.element,
    };
  };
  const toComposer = (items: PickedElement[], text?: string) => {
    if (!addToComposer(items.map(asItem), text)) toast.info(ev.needChat());
  };
  const onSubmit = (action: PickAction) => {
    toComposer(action.items, action.mode === "send" ? action.text : undefined);
    pick.closePopover();
  };
  const addNote = (items: PickedElement[]) => {
    const { notes: next, added } = addNotes(notes, items, () => (noteId.current += 1));
    if (!added && items.length && next.length === notes.length) toast.info(ev.notesFull());
    setNotes(next);
    edit.select(null);
    setNotesOpen(true);
  };
  const sendNotes = async () => {
    const items = notes.slice(0, NOTE_CONTEXT_LIMIT).map((note) => note.element);
    const text = notesMessage(notes, ev.notesHeader());
    if (noteShots) {
      const files = await Promise.all(
        notes.map(async (note, index) => {
          const image =
            note.element.image ??
            (await pickBridge.current?.shot({
              src: note.element.src,
              selector: note.element.selector ?? note.element.path,
            }));
          return image ? shotFile(image, `${index + 1}-${note.element.tag}`) : null;
        }),
      );
      const ready = files.filter((file): file is File => file !== null);
      if (ready.length < notes.length) toast.warning(ev.shotFailed());
      if (ready.length) addFilesToComposer(ready);
    }
    toComposer(items, text);
    setNotes([]);
  };

  const saveAs = async () => {
    if (!sessionId || saving) return;
    setSaving(true);
    try {
      const title = attachment.name.replace(/\.html?$/i, "") || attachment.name;
      const saved = await api.post<ArtifactDetail>(
        `/assistant/sessions/${sessionId}/artifacts/from-attachment`,
        {
          attachment_id: attachment.id,
          title,
          html: edit.display === null ? html : edit.content(),
        },
      );
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sessionId] });
      toast.success(ev.savedAs(saved.title));
      edit.stop();
      onOpenArtifact?.(saved.id);
    } catch (error) {
      toast.error(ev.saveAsFailed(error instanceof Error ? error.message : String(error)));
    } finally {
      setSaving(false);
    }
  };

  const editHooks: EditHooks = {
    active: edit.active,
    onSelect: (item) => {
      setNotesOpen(false);
      edit.select(item);
    },
    onText: (src, before, after) => {
      if (edit.text(src, before, after, pe.textEdited()) === "not-static")
        toast.warning(pe.notStatic());
    },
    onExit: () => (edit.selection ? edit.select(null) : edit.stop()),
    onRemove: (src) => {
      const failure = edit.apply({ remove: true }, pe.deleteElement(), src);
      if (failure) toast.error(failure);
    },
    onMove: (src, where, to) => {
      const failure = edit.apply({ move: { where, target: to } }, pe.moved(), src, true);
      if (failure) {
        toast.error(failure);
        edit.redraw();
      }
    },
    onUndo: (redo) => (redo ? edit.redo() : edit.undo()),
    labels: { remove: pe.deleteElement(), parent: pe.selectParent(), card: pe.card() },
    bridge: edit.bridge,
  };
  const target =
    edit.selection && statics
      ? editTarget(edit.source, edit.selection.src, statics.components, statics.card ?? [])
      : null;
  const ancestors =
    edit.selection && edit.active
      ? ancestorsOf(edit.source, edit.selection.src).map((tag) => ({
          src: tag.src,
          label: `${tag.name}${tag.attrs.class ? `.${tag.attrs.class.split(/\s+/)[0]}` : ""}`,
        }))
      : [];
  const pageHtml = edit.display ?? html;

  return (
    <div className="flex h-full min-h-0 flex-col" data-slot="html-file-preview">
      <div
        className="bg-muted/40 flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs"
        data-slot="attachment-banner"
      >
        <span className="text-muted-foreground min-w-0 flex-1" title={ev.attachmentBanner()}>
          {ev.attachmentBanner()}
        </span>
        <Button
          type="button"
          size="xs"
          variant={picking ? "default" : "outline"}
          aria-pressed={picking !== null}
          data-tool="pick"
          onClick={() => {
            if (!picking) edit.stop();
            pick.start(picking ? null : "click");
          }}
        >
          <MousePointerClick />
          {ev.pick()}
        </Button>
        <Button
          type="button"
          size="xs"
          variant={edit.active ? "default" : "outline"}
          aria-pressed={edit.active}
          data-tool="edit"
          onClick={() => {
            if (edit.active) edit.stop();
            else {
              pick.end();
              edit.start();
            }
          }}
        >
          <PencilRuler />
          {ev.edit()}
        </Button>
        <Button
          type="button"
          size="xs"
          variant={notesOpen ? "secondary" : "outline"}
          aria-pressed={notesOpen}
          data-tool="notes"
          onClick={() => {
            edit.select(null);
            setNotesOpen((open) => !open);
          }}
        >
          <MessageSquareText />
          {ev.notes()}
          {notes.length ? <span className="tabular-nums">{notes.length}</span> : null}
        </Button>
        <Button
          type="button"
          size="xs"
          disabled={!sessionId || saving}
          title={ev.attachmentBanner()}
          data-action="save-as-page"
          onClick={() => void saveAs()}
        >
          <Save />
          {saving ? ev.savingAs() : ev.saveAs()}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div ref={area} className="relative min-h-0 min-w-0 flex-1" data-slot="page-area">
          <div className={cn("flex h-full min-h-96 flex-col")}>
            <DataAppViewer
              html={pageHtml}
              canExport
              picking={picking}
              onPicked={pick.onPicked}
              onPickEnd={pick.end}
              edit={editHooks}
              mark
              canEdit
              pickBridge={pickBridge}
            />
          </div>
          {edit.active && !edit.selection ? (
            <div
              className="bg-background/95 text-muted-foreground pointer-events-none absolute bottom-3 left-1/2 z-10 max-w-[90%] -translate-x-1/2 rounded-lg border px-3 py-1.5 text-xs shadow-md"
              data-slot="edit-hint"
            >
              {ev.panelHint()}
            </div>
          ) : null}
          {picking && !picks ? (
            <PickHint picking={picking} onMode={pick.start} onCancel={pick.end} />
          ) : null}
          {picks ? (
            <PickPopover
              key={picks.nonce}
              items={picks.items}
              bounds={picks.bounds}
              onSubmit={onSubmit}
              onAddNote={addNote}
              shoot={(item) =>
                pickBridge.current?.shot({ src: item.src, selector: item.selector ?? item.path }) ??
                Promise.resolve(null)
              }
              onClose={pick.closePopover}
            />
          ) : null}
        </div>
        {notesOpen && !edit.selection ? (
          <NotesPanel
            notes={notes}
            canSend
            shots={noteShots}
            onShots={(on) => {
              setNoteShots(on);
              saveShotPref(on);
            }}
            onText={(id, text) => setNotes((list) => updateNote(list, id, text))}
            onRemove={(id) => setNotes((list) => removeNote(list, id))}
            onClear={() => setNotes([])}
            onSend={() => void sendNotes()}
            onClose={() => setNotesOpen(false)}
          />
        ) : null}
        {edit.active && edit.selection ? (
          <EditPanel
            key={edit.selection.src}
            item={edit.selection}
            target={target}
            ancestors={ancestors}
            history={{
              canUndo: edit.canUndo,
              canRedo: edit.canRedo,
              undo: edit.undo,
              redo: edit.redo,
            }}
            onSelectSrc={(src) =>
              void edit.bridge.current?.select(src).then((item) => item && edit.select(item))
            }
            source={edit.source}
            vars={vars}
            save={edit.save}
            changed={edit.changed}
            canAsk
            onApply={(change, label) =>
              editableSrc(edit.selection!.src) ? edit.apply(change, label) : null
            }
            onAsk={(text) => edit.selection && toComposer([edit.selection], text)}
            onAdd={() => edit.selection && toComposer([edit.selection])}
            onReset={edit.reset}
            onRetry={edit.retry}
            onReload={edit.reload}
            onClose={() => {
              edit.select(null);
              void edit.bridge.current?.select(null);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
