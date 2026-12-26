"use client";

import { ArrowUp, ChevronDown } from "lucide-react";
import { CARD, CARD_QUIET, CARD_WAITING } from "@/components/assistant/card-shell";
import { useRef, useState, type KeyboardEvent } from "react";

import { useAssistantActions } from "@/components/assistant/assistant-context";
import { CheckDraw } from "@/components/icons/animated";
import { Reveal } from "@/components/motion";
import { useLocale } from "@/i18n/provider";
import { askAnswerText, askInput } from "@/lib/assistant/ask";
import { t } from "@/lib/assistant/text";
import type { UiPart } from "@/lib/assistant/tool-groups";
import { cn } from "@/lib/utils";










export function AskCard({ part, answered }: { part: UiPart; answered: boolean }) {
  useLocale();
  const { sendText } = useAssistantActions();
  const ask = askInput(part.input);
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const [writing, setWriting] = useState(false);

  const [sent, setSent] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  if (!ask) return null;

  const done = answered || sent !== null;
  const locked = done || !sendText || part.state !== "output-available";
  const waiting = !done && !sendText && part.state === "output-available";
  const count = ask.options.length + (ask.allowOther ? 1 : 0);

  const send = (text: string | null) => {
    if (!text || locked) return;
    setSent(text);
    sendText?.(text);
  };
  const choose = (index: number) => {
    if (locked) return;
    if (index === ask.options.length) {
      setWriting(true);
      return;
    }
    const option = ask.options[index];
    if (!ask.multiple) return send(askAnswerText(ask.question, [option], ""));
    setPicked(picked.includes(option) ? picked.filter((o) => o !== option) : [...picked, option]);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (locked || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target instanceof HTMLInputElement) return;
    const digit = Number(event.key);
    if (Number.isInteger(digit) && digit >= 1 && digit <= count) {
      event.preventDefault();
      choose(digit - 1);
      return;
    }
    const at = rows.current.findIndex((row) => row === document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    rows.current[(at + step + count) % count]?.focus();
  };

  const showOptions = !done || expanded;
  const otherText = askAnswerText(ask.question, picked, other);

  return (

    <div
      className={cn(CARD, done ? CARD_QUIET : CARD_WAITING, "p-1.5 text-[13px] leading-5")}
      data-slot="ask-card"
      data-state={done ? "answered" : "open"}
      onKeyDown={onKeyDown}
    >
      {done ? (

        <button
          type="button"
          className="text-muted-foreground hover:text-foreground/90 hover:bg-foreground/[0.04] flex h-8 w-full items-center gap-2 rounded-lg px-1.5 text-left transition-colors duration-150"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <CheckDraw className="text-primary size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{sent ?? ask.question}</span>
          <span className="shrink-0 text-xs">{t.answered()}</span>
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 transition-transform duration-200",
              expanded && "rotate-180",
            )}
          />
        </button>
      ) : (
        <div className="flex h-7 items-center gap-2 pr-0.5 pl-1.5">
          <span className="bg-warning/15 text-warning h-[18px] rounded-[5px] px-1.5 text-[11px] leading-[18px] font-medium">
            {waiting ? t.statusPending() : t.askNeedsYou()}
          </span>
          {ask.multiple ? (
            <span className="text-muted-foreground text-xs">{t.multipleChoice()}</span>
          ) : null}
        </div>
      )}
      <Reveal open={showOptions}>
        <div className="flex flex-col gap-0.5">
          <p className="text-foreground px-1.5 pt-1 pb-0.5 text-sm leading-5 font-medium">
            {ask.question}
          </p>
          {ask.options.map((option, index) => {
            const on = picked.includes(option);
            return (
              <button
                key={option}
                ref={(el) => {
                  rows.current[index] = el;
                }}
                type="button"
                disabled={locked}
                aria-pressed={ask.multiple ? on : undefined}
                onClick={() => choose(index)}
                className={cn(ROW, "text-foreground/90 font-medium", on && "bg-primary/[0.07]")}
              >
                <span
                  className={cn(
                    KEY,
                    on &&
                      "bg-primary text-primary-foreground group-hover/row:bg-primary group-focus-visible/row:bg-primary shadow-none group-hover/row:shadow-none group-focus-visible/row:shadow-none",
                  )}
                >
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1">{option}</span>
                {index === ask.recommended ? (
                  <span className="bg-foreground/[0.05] text-muted-foreground h-[18px] shrink-0 rounded-[5px] px-1.5 text-[11px] leading-[18px] font-medium">
                    {t.askRecommended()}
                  </span>
                ) : null}
              </button>
            );
          })}
          {ask.allowOther ? (
            writing && !locked ? (

              <div
                className={cn(ROW, "bg-foreground/[0.04] hover:bg-foreground/[0.04] cursor-text")}
              >
                <span
                  className={cn(
                    KEY,
                    "bg-card shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_1px_2px_rgb(0_0_0/0.08)]",
                  )}
                >
                  {count}
                </span>
                <input
                  autoFocus
                  value={other}
                  maxLength={80}
                  placeholder={t.askOtherPlaceholder()}
                  aria-label={t.askOther()}
                  className="text-foreground placeholder:text-muted-foreground h-7 min-w-0 flex-1 bg-transparent outline-none"
                  onChange={(event) => setOther(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      send(askAnswerText(ask.question, ask.multiple ? picked : [], other));
                    }
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      setWriting(false);
                      rows.current[count - 1]?.focus();
                    }
                  }}
                />
                <button
                  type="button"
                  aria-label={t.answer()}
                  disabled={!askAnswerText(ask.question, ask.multiple ? picked : [], other)}
                  onClick={() =>
                    send(askAnswerText(ask.question, ask.multiple ? picked : [], other))
                  }
                  className="bg-foreground text-background grid size-6 shrink-0 place-items-center rounded-full transition-[opacity,transform] duration-150 active:scale-90 disabled:opacity-25"
                >
                  <ArrowUp className="size-3.5" />
                </button>
              </div>
            ) : (
              <button
                ref={(el) => {
                  rows.current[ask.options.length] = el;
                }}
                type="button"
                disabled={locked}
                onClick={() => choose(ask.options.length)}
                className={cn(ROW, "text-muted-foreground")}
              >
                <span className={KEY}>{count}</span>
                {t.askSomethingElse()}
              </button>
            )
          ) : null}
          {ask.multiple && !locked && !writing ? (
            <div className="flex justify-end px-1 pt-1 pb-0.5">
              <button
                type="button"
                disabled={!otherText}
                onClick={() => send(otherText)}
                className="bg-foreground text-background h-7 rounded-full px-3 text-xs font-medium transition-[opacity,transform] duration-150 active:scale-95 disabled:opacity-25"
              >
                {t.answer()}
              </button>
            </div>
          ) : null}
        </div>
      </Reveal>
    </div>
  );
}


const ROW =
  "group/row flex min-h-9 w-full items-center gap-2.5 rounded-lg py-1 pr-2 pl-1.5 text-left outline-none transition-colors duration-[120ms] hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.04] disabled:cursor-default disabled:hover:bg-transparent";

const KEY =
  "figure grid size-[22px] shrink-0 place-items-center rounded-md bg-foreground/[0.05] text-xs font-medium text-muted-foreground transition-[background-color,box-shadow] duration-[120ms] group-hover/row:bg-card group-hover/row:shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_1px_2px_rgb(0_0_0/0.08)] group-focus-visible/row:bg-card group-focus-visible/row:shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_1px_2px_rgb(0_0_0/0.08)] group-disabled/row:group-hover/row:bg-foreground/[0.05] group-disabled/row:group-hover/row:shadow-none";
