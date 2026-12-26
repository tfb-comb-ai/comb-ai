"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { addFilesToComposer, addToComposer } from "@/lib/assistant/composer-bus";
import { readShotPref, saveShotPref, shotFile } from "@/lib/assistant/pick-shot";
import { fv } from "@/lib/file-view-text";
import { ev } from "@/lib/assistant/edit-v2-text";
import { pinContext, releaseOnceContext } from "@/lib/assistant/context-registry";
import { anchorOf, elementItem, elementLabel, popoverPosition } from "@/lib/assistant/picked";
import { t } from "@/lib/assistant/text";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import type { PickedElement } from "@/lib/data-app";

const WIDTH = 320;

const HEIGHT = 156;

const HEIGHT_WITH_CARD = 190;

const RELEASE_AFTER_MS = 15_000;













export type PickAction = {
  mode: "send" | "add";
  text: string;
  items: PickedElement[];

  query?: NativeQueryRequest;
};

export function PickPopover({
  items,
  artifact,
  bounds,
  sendText,
  latestRequest,
  onSource,
  onProps,
  onSubmit,
  onClose,
  onAddNote,
  shoot,
}: {

  onAddNote?: (items: PickedElement[]) => void;

  shoot?: (item: PickedElement) => Promise<string | null>;
  items: PickedElement[];

  artifact?: { id: string; version: number; html?: string };

  bounds: { width: number; height: number };

  sendText?: (text: string) => boolean;

  latestRequest?: (card: string) => NativeQueryRequest | undefined;

  onSource?: (card: { id: string; title: string }) => void;

  onProps?: (card: { id: string; title: string }) => void;

  onSubmit?: (action: PickAction) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");


  const shots = shoot ? items : items.filter((item) => item.image);
  const [shot, setShot] = useState(readShotPref);
  const withShot = shot && shots.length > 0;

  const card = items.length === 1 && items[0]!.card ? items[0]! : null;
  const position = popoverPosition(anchorOf(items), bounds, {
    width: WIDTH,
    height: card ? HEIGHT_WITH_CARD : HEIGHT,
  });
  const label =
    items.length > 1 ? t.pickedCount(items.length) : t.contextElement(elementLabel(items[0]!));
  const asItems = () => (artifact ? items.map((item) => elementItem(artifact, item)) : []);
  const ready = Boolean(onSubmit ?? sendText);

  const canSend = ready && text.trim().length > 0 && !withShot;


  const sendWith = (body: string, query?: NativeQueryRequest) => {
    if (onSubmit) {
      if (body) onSubmit({ mode: "send", text: body, items, query });
      return;
    }
    if (!sendText || !body) return;

    for (const item of asItems())
      pinContext(query ? { ...item, query: query as unknown as Record<string, unknown> } : item, {
        once: true,
      });
    if (!sendText(body)) {
      releaseOnceContext();
      toast.error(t.stillGenerating());
      return;
    }
    setTimeout(releaseOnceContext, RELEASE_AFTER_MS);
    onClose();
  };
  const send = () => sendWith(text.trim());
  const add = () => {
    if (withShot && !onSubmit)
      void Promise.all(
        shots.map(async (item) => {
          const image = item.image ?? (shoot ? await shoot(item) : null);
          return image ? shotFile(image, item.title ?? item.card ?? item.tag) : null;
        }),
      ).then((files) => {
        const ready = files.filter((file): file is File => file !== null);
        if (ready.length < shots.length) toast.warning(ev.shotFailed());
        if (ready.length && !addFilesToComposer(ready)) toast.info(fv.openChatFirst());
      });
    if (onSubmit) return onSubmit({ mode: "add", text: "", items });

    const picked = asItems();
    if (!addToComposer(picked)) for (const item of picked) pinContext(item);
    onClose();
  };

  return (
    <div
      className="bg-popover text-popover-foreground absolute z-20 flex flex-col gap-2 rounded-lg border p-2 shadow-lg"
      style={{ left: position.left, top: position.top, width: WIDTH }}
      role="dialog"
      aria-label={t.pickPopoverLabel()}
      data-slot="pick-popover"
    >
      <div className="truncate px-0.5 text-xs font-medium" data-slot="pick-label">
        {label}
      </div>
      <Textarea
        autoFocus
        rows={2}
        value={text}
        placeholder={t.pickAskPlaceholder()}
        className="min-h-14 resize-none text-sm"
        data-slot="pick-input"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      {card ? (
        <div className="flex flex-wrap items-center gap-1" data-slot="pick-card-actions">
          {onSource ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              data-slot="pick-source"
              onClick={() => {
                onSource({ id: card.card!, title: card.title ?? card.card! });
                onClose();
              }}
            >
              {t.cardSource()}
            </Button>
          ) : null}
          {onProps ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              data-slot="pick-props"
              onClick={() => {
                onProps({ id: card.card!, title: card.title ?? card.card! });
                onClose();
              }}
            >
              {t.cardProps()}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={!ready}
            title={ready ? undefined : t.stillGenerating()}
            data-slot="pick-how"
            onClick={() => sendWith(t.howNumberCameAsk(), latestRequest?.(card.card!))}
          >
            {t.howNumberCameButton()}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {shots.length && !onSubmit ? (
          <label
            className="text-muted-foreground mr-auto flex items-center gap-1.5 text-xs"
            data-slot="pick-shot"
            title={ev.shotFonts()}
          >
            <Checkbox
              checked={shot}
              onCheckedChange={(value) => {
                setShot(value === true);
                saveShotPref(value === true);
              }}
            />
            {fv.attachShot()}
          </label>
        ) : null}
        {onAddNote ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="pick-note"
            onClick={() => {
              onAddNote(items);
              onClose();
            }}
          >
            {ev.addNote()}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" data-slot="pick-add" onClick={add}>
          {t.addToChat()}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!canSend}
          title={withShot ? fv.shotNeedsComposer() : ready ? undefined : t.stillGenerating()}
          data-slot="pick-send"
          onClick={send}
        >
          {t.send()}
        </Button>
      </div>
    </div>
  );
}
