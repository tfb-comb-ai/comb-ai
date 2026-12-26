"use client";

import {
  ChevronLeft,
  ChevronRight,
  Gauge,
  GitBranchPlus,
  Pencil,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { Copy, RefreshCw, CheckDraw } from "@/components/icons/animated";
import { memo, useEffect, useRef, useState } from "react";

import { MessageAction, MessageActions } from "@/components/ai-elements/message";
import { ComposerEditor } from "@/components/assistant/composer-editor";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import type { FeedbackOut, FeedbackSave } from "@/lib/assistant.gen";
import type { DisplayMessage } from "@/lib/assistant/branches";
import { copyToClipboard } from "@/lib/assistant/clipboard";
import { messageCopyText } from "@/lib/assistant/conversation-text";
import { REASONS, feedbackClick } from "@/lib/assistant/feedback";
import { reasonLabel } from "@/lib/assistant/feedback-labels";
import { t } from "@/lib/assistant/text";
import type { UiPart } from "@/lib/assistant/tool-groups";
import { costText, type TurnUsage } from "@/lib/assistant/usage";


export function BranchSwitcher({
  message,
  disabled,
  onSwitch,
}: {
  message: DisplayMessage;
  disabled: boolean;
  onSwitch: (messageId: string) => void;
}) {
  const siblings = message.metadata?.siblings ?? [message.id];
  if (siblings.length < 2) return null;
  const index = Math.max(0, siblings.indexOf(message.id));
  return (
    <div className="text-muted-foreground flex items-center text-xs" data-slot="branch-switcher">
      <MessageAction
        label={t.previousVersion()}
        disabled={disabled || index === 0}
        onClick={() => onSwitch(siblings[index - 1]!)}
      >
        <ChevronLeft className="size-3.5" />
      </MessageAction>
      <span aria-label={t.chartVersion(index + 1, siblings.length)}>
        {index + 1}/{siblings.length}
      </span>
      <MessageAction
        label={t.nextVersion()}
        disabled={disabled || index === siblings.length - 1}
        onClick={() => onSwitch(siblings[index + 1]!)}
      >
        <ChevronRight className="size-3.5" />
      </MessageAction>
    </div>
  );
}


function CopyAction({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const label = done ? t.copied() : t.copy();
  return (
    <MessageAction
      label={label}
      tooltip={label}
      data-slot="message-copy"
      onClick={async () => {
        if (!(await copyToClipboard(text))) return;
        setDone(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <CheckDraw className="size-3.5" /> : <Copy className="size-3.5" />}
    </MessageAction>
  );
}





function FeedbackButtons({
  messageId,
  feedback,
  disabled,
  onRate,
}: {
  messageId: string;
  feedback: FeedbackOut | null | undefined;
  disabled: boolean;
  onRate: (messageId: string, body: FeedbackSave | null) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof REASONS)[number] | null>(null);
  const [comment, setComment] = useState("");
  const [pending, setPending] = useState(false);
  const run = async (body: FeedbackSave | null) => {
    setPending(true);
    try {
      await onRate(messageId, body);
      setOpen(false);
    } catch {

    } finally {
      setPending(false);
    }
  };
  const click = (rating: "up" | "down") => {
    const action = feedbackClick(feedback, rating);
    if (action.type === "open") {
      setReason(null);
      setComment("");
      setOpen(true);
    } else void run(action.type === "save" ? action.body : null);
  };
  return (
    <div className="flex items-center" data-slot="feedback">
      <MessageAction
        label={t.feedbackUp()}
        tooltip={t.feedbackUp()}
        disabled={disabled || pending}
        aria-pressed={feedback?.rating === "up"}
        className={feedback?.rating === "up" ? "text-foreground" : "text-muted-foreground"}
        data-slot="feedback-up"
        onClick={() => click("up")}
      >
        <ThumbsUp className="size-3.5" />
      </MessageAction>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <span className="inline-flex">
            <MessageAction
              label={t.feedbackDown()}
              tooltip={t.feedbackDown()}
              disabled={disabled || pending}
              aria-pressed={feedback?.rating === "down"}
              className={feedback?.rating === "down" ? "text-foreground" : "text-muted-foreground"}
              data-slot="feedback-down"
              onClick={() => click("down")}
            >
              <ThumbsDown className="size-3.5" />
            </MessageAction>
          </span>
        </PopoverAnchor>
        <PopoverContent align="start" className="w-72 space-y-3" data-slot="feedback-panel">
          <p className="text-sm font-medium">{t.feedbackPanelTitle()}</p>
          <RadioGroup
            value={reason ?? ""}
            onValueChange={(value) => setReason(value as (typeof REASONS)[number])}
            className="gap-2"
          >
            {REASONS.map((key) => (
              <label key={key} className="flex items-center gap-2 text-sm">
                <RadioGroupItem value={key} />
                {reasonLabel(key)}
              </label>
            ))}
          </RadioGroup>
          <Textarea
            value={comment}
            maxLength={2000}
            placeholder={t.feedbackCommentPlaceholder()}
            onChange={(event) => setComment(event.currentTarget.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              {t.cancel()}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() =>
                void run({ rating: "down", ...(reason ? { reason } : {}), comment: comment.trim() })
              }
            >
              {t.feedbackSubmit()}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}






export const MessageRow = memo(function MessageRow({
  message,
  busy,
  onEdit,
  onRegenerate,
  onSwitch,
  onFork,
  feedback,
  onRate,
}: {
  message: DisplayMessage;
  busy: boolean;
  onEdit: (messageId: string) => void;
  onRegenerate: (messageId: string) => void;
  onSwitch: (messageId: string) => void;

  onFork?: (messageId: string) => void;

  feedback?: FeedbackOut | null;
  onRate?: (messageId: string, body: FeedbackSave | null) => Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();
  const copyText = messageCopyText({ role: message.role, parts: message.parts as UiPart[] });
  return (
    <MessageActions
      className={message.role === "user" ? "justify-end" : undefined}
      data-slot="message-actions"
    >
      <BranchSwitcher message={message} disabled={busy} onSwitch={onSwitch} />
      {message.role === "assistant" && message.metadata?.model ? (
        <span className="text-muted-foreground text-xs" data-slot="message-model">
          {message.metadata.model}
          {message.metadata.thinking ? ` · ${t.thinkingOption(message.metadata.thinking)}` : ""}
        </span>
      ) : null}
      {message.role === "assistant" && message.metadata?.memories?.length ? (
        <span className="text-muted-foreground text-xs" data-slot="message-memories">
          {t.memoryUsedLine(message.metadata.memories.map((m) => m.title).join("、"))}
        </span>
      ) : null}
      {copyText.trim() ? <CopyAction text={copyText} /> : null}
      {message.role === "user" ? (
        <MessageAction
          label={t.edit()}
          tooltip={t.edit()}
          disabled={busy}
          onClick={() => onEdit(message.id)}
        >
          <Pencil className="size-3.5" />
        </MessageAction>
      ) : (
        <MessageAction
          label={t.regenerate()}
          tooltip={t.regenerate()}
          disabled={busy}
          onClick={() => onRegenerate(message.id)}
        >
          <RefreshCw className="size-3.5" />
        </MessageAction>
      )}
      {message.role === "assistant" && onRate ? (
        <FeedbackButtons
          messageId={message.id}
          feedback={feedback}
          disabled={busy}
          onRate={onRate}
        />
      ) : null}
      {message.role === "assistant" && onFork ? (
        <MessageAction
          label={t.forkHere()}
          tooltip={t.forkHere()}
          disabled={busy}
          onClick={() => onFork(message.id)}
        >
          <GitBranchPlus className="size-3.5" />
        </MessageAction>
      ) : null}
      {message.role === "assistant" && message.metadata?.usage ? (
        <UsageToggle usage={message.metadata.usage} />
      ) : null}
    </MessageActions>
  );
});


function UsageToggle({ usage }: { usage: TurnUsage }) {
  const { locale: uiLocale } = useLocale();
  const [open, setOpen] = useState(false);
  const number = new Intl.NumberFormat(uiLocale);
  const cost = costText(usage);
  return (
    <>
      <MessageAction
        label={t.usageToggle()}
        tooltip={t.usageToggle()}
        onClick={() => setOpen(!open)}
      >
        <Gauge className="size-3.5" />
      </MessageAction>
      {open ? (
        <span className="text-muted-foreground text-xs" data-slot="turn-usage">
          {t.usageLine(
            number.format(usage.input_tokens ?? 0),
            number.format(usage.output_tokens ?? 0),
          )}
          {cost ? ` · ${t.usageCost(cost)}` : ""}
        </span>
      ) : null}
    </>
  );
}


export function EditBox({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const { locale: uiLocale } = useLocale();
  const [text, setText] = useState(initial);
  return (
    <div className="flex w-full flex-col gap-2" data-slot="edit-box">

      <div className="border-input focus-within:border-ring rounded-lg border">
        <ComposerEditor
          autoFocus
          value={text}
          maxLength={50_000}
          submitOnEnter={false}
          onChange={setText}
          data-slot="edit-editor"
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {t.cancel()}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!text.trim() || text.trim() === initial.trim()}
          onClick={() => onSave(text.trim())}
        >
          {t.saveAndSend()}
        </Button>
      </div>
    </div>
  );
}
