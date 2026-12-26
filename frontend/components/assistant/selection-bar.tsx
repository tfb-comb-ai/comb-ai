"use client";

import { Copy, MessageSquarePlus, Send, Sparkles } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import type { ChatContextItem } from "@/lib/assistant.gen";
import { addToComposer, sendToChat } from "@/lib/assistant/composer-bus";
import { quickPrompts, sbt } from "@/lib/assistant/selection-text";
import { t } from "@/lib/assistant/text";
import { fv } from "@/lib/file-view-text";


export type BarSelection = {
  at: { x: number; y: number };
  items: ChatContextItem[];

  text: string;

  quote?: { text: string; from: string };
};


export type BarAction = { id: string; label: string; icon?: ReactNode; run: () => void };

const GAP = 12;
const MARGIN = 8;









export function SelectionBar({
  selection,
  editable,
  sheet = false,
  onClose,
  actions = [],
}: {
  selection: BarSelection;
  editable: boolean;

  sheet?: boolean;
  onClose: () => void;
  actions?: BarAction[];
}) {
  useLocale();
  const box = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState("");
  const [pos, setPos] = useState({ left: selection.at.x, top: selection.at.y + GAP });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(
      MARGIN,
      Math.min(selection.at.x - 24, window.innerWidth - width - MARGIN),
    );
    const below = selection.at.y + GAP;
    const top =
      below + height > window.innerHeight - MARGIN ? selection.at.y - GAP - height : below;
    setPos({ left, top: Math.max(MARGIN, top) });
  }, [selection.at.x, selection.at.y, asking]);

  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [onClose]);

  const withQuote = (prompt: string) =>
    selection.quote
      ? `${prompt}\n\n${selection.quote.text
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n")}\n\n（${selection.quote.from}）`
      : prompt;
  const send = (prompt: string) => {
    if (!sendToChat(withQuote(prompt), selection.items)) {
      toast.info(t.stillGenerating());
      return;
    }
    onClose();
  };
  const add = () => {
    const ok = selection.quote
      ? addToComposer([], withQuote("").trim())
      : addToComposer(selection.items);
    if (!ok) toast.info(fv.openChatFirst());
    else onClose();
  };
  const copy = () => {
    void navigator.clipboard.writeText(selection.text).then(
      () => toast.success(sbt.copied()),
      () => undefined,
    );
    onClose();
  };
  const submit = () => {
    const body = text.trim();
    if (!body) return;
    send(editable ? sbt.editPrompt(body) : body);
  };
  const quick = quickPrompts(editable, sheet);

  return (
    <div
      ref={box}
      role="toolbar"
      aria-label={sbt.bar()}
      data-slot="selection-bar"
      className="bg-popover text-popover-foreground fixed z-50 flex max-w-[min(92vw,460px)] flex-col gap-1 rounded-lg border p-1 shadow-lg"
      style={{ left: pos.left, top: pos.top }}

      onMouseDown={(event) => {
        if ((event.target as HTMLElement).tagName !== "INPUT") event.preventDefault();
      }}
    >
      <div className="flex flex-wrap items-center gap-0.5">
        <Button
          type="button"
          size="sm"
          variant={asking ? "secondary" : "ghost"}
          className="h-7 gap-1 px-2 text-xs font-medium"
          data-action="selection-ask"
          onClick={() => setAsking((open) => !open)}
        >
          <Sparkles className="text-primary size-3.5" />
          {editable ? sbt.edit() : sbt.ask()}
        </Button>
        {quick.map(([label, prompt]) => (
          <Button
            key={label}
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            data-action="selection-quick"
            onClick={() => send(prompt)}
          >
            {label}
          </Button>
        ))}
        <span className="bg-border mx-0.5 h-4 w-px" aria-hidden />
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          title={sbt.addToChat()}
          aria-label={sbt.addToChat()}
          data-action="selection-add"
          onClick={add}
        >
          <MessageSquarePlus className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          title={sbt.copy()}
          aria-label={sbt.copy()}
          data-action="selection-copy"
          onClick={copy}
        >
          <Copy className="size-3.5" />
        </Button>
        {actions.map((action) => (
          <Button
            key={action.id}
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 gap-1 px-2 text-xs"
            data-action={`selection-${action.id}`}
            onClick={() => {
              action.run();
              onClose();
            }}
          >
            {action.icon}
            {action.label}
          </Button>
        ))}
      </div>
      {asking ? (
        <div className="flex items-center gap-1 px-1 pb-0.5">
          <input
            autoFocus
            className="bg-background h-7 min-w-0 flex-1 rounded-md border px-2 text-xs outline-none focus-visible:ring-2"
            placeholder={editable ? sbt.editHint() : sbt.askHint()}
            value={text}
            data-slot="selection-input"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <Button
            type="button"
            size="icon"
            className="size-7"
            aria-label={sbt.send()}
            disabled={!text.trim()}
            onClick={submit}
          >
            <Send className="size-3.5" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}






export function useSelectionBar(
  root: RefObject<HTMLElement | null>,
  read: () => Omit<BarSelection, "at"> | null | Promise<Omit<BarSelection, "at"> | null>,
  when: (gesture: { moved: boolean; clicks: number }) => boolean,
  enabled = true,
) {
  const [selection, setSelection] = useState<BarSelection | null>(null);
  const latest = useRef({ read, when });
  latest.current = { read, when };


  useEffect(() => {
    if (!enabled) return;
    const inside = (event: Event) => !!root.current?.contains(event.target as Node);
    let start: { x: number; y: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const down = (event: PointerEvent) => {
      if ((event.target as HTMLElement).closest?.('[data-slot="selection-bar"]')) return;
      if (!inside(event)) return;
      start = { x: event.clientX, y: event.clientY };
      setSelection(null);
    };
    const up = (event: PointerEvent) => {
      if (!start || event.button !== 0) return;
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 4;
      const clicks = event.detail;
      const at = { x: event.clientX, y: event.clientY };
      start = null;
      if (!latest.current.when({ moved, clicks })) return;

      if (timer) clearTimeout(timer);

      timer = setTimeout(() => {
        void Promise.resolve(latest.current.read()).then(
          (sel) => sel && setSelection({ ...sel, at }),
          () => undefined,
        );
      }, 80);
    };
    const key = (event: KeyboardEvent) => {
      if (inside(event) && event.key !== "Shift" && event.key !== "Escape") setSelection(null);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("keydown", key, true);
      if (timer) clearTimeout(timer);
    };
  }, [root, enabled]);
  const close = useCallback(() => setSelection(null), []);
  return { selection, close };
}
