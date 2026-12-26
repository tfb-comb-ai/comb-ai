"use client";

import { AlertCircle, FileIcon, FileText, ImageIcon, Loader2, X } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { toast } from "sonner";

import {
  PromptInputButton,
  usePromptInputAttachments,
} from "@/components/ai-elements/prompt-input";
import { useAssistantActions } from "@/components/assistant/assistant-context";
import { HelpTip } from "@/components/help-tip";
import { Badge } from "@/components/ui/badge";
import { useLocale } from "@/i18n/provider";
import { unreadable } from "@/lib/assistant/attachments/input";
import type { AttachmentRef } from "@/lib/assistant/attachments/refs";
import { assistantSessions } from "@/lib/assistant/hooks";
import { t } from "@/lib/assistant/text";
import { formatBytes, saveToDownloadCenter } from "@/lib/download-center";
import { ot } from "@/lib/office/text";
import { editableOnline, useOpenOfficeAttachment } from "@/lib/office/use-open-office";
import { cn } from "@/lib/utils";

const CHIP =
  "bg-background flex h-10 max-w-60 items-center gap-2 rounded-md border px-1.5 pr-2 text-left text-xs";






export function AttachmentChip({
  name,
  size,
  kind,
  thumbnail,
  generated = false,
  busy,
  error,
  onRemove,
  onOpen,
  openLabel,
}: {
  name: string;
  size: number;
  kind?: AttachmentRef["kind"];
  thumbnail?: string;

  generated?: boolean;

  busy?: string;
  error?: string;
  onRemove?: () => void;
  onOpen?: () => void;

  openLabel?: string;
}) {
  const Icon = error
    ? AlertCircle
    : kind === "image"
      ? ImageIcon
      : kind === "document"
        ? FileText
        : FileIcon;
  const title = error ?? busy ?? (onOpen ? `${name} · ${openLabel ?? t.downloadOriginal()}` : name);
  const noContent =
    !busy && !error && unreadable({ kind, source: generated ? "generated" : "upload" });
  const body = (
    <>
      <span className="bg-muted flex size-7 shrink-0 items-center justify-center overflow-hidden rounded">
        {busy ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : thumbnail && !error ? (

          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbnail} alt="" className="size-7 object-cover" />
        ) : (
          <Icon className={cn("size-3.5", error ? "text-destructive" : "text-muted-foreground")} />
        )}
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate">{name}</span>
        <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
          <span className="shrink-0">{formatBytes(size)}</span>
          {noContent ? (
            <span
              className="truncate text-amber-700 dark:text-amber-400"
              data-slot="attachment-unreadable"
            >
              {t.attachmentUnreadable()}
            </span>
          ) : null}
          {generated ? (
            <Badge variant="secondary" className="h-4 px-1 text-[10px]">
              {t.generatedAttachment()}
            </Badge>
          ) : null}
        </span>
      </span>
    </>
  );
  const common = {
    title,
    "data-slot": "attachment-chip",
    "data-status": error ? "failed" : busy ? "busy" : "ready",
  };

  const tip = noContent ? (
    <HelpTip side="top" className="-mx-1">
      {t.attachmentUnreadableHint()}
    </HelpTip>
  ) : null;
  if (onOpen)
    return (
      <div className={cn(CHIP, "hover:bg-accent")} {...common}>
        <button
          type="button"
          className="flex h-full min-w-0 items-center gap-2 text-left"
          aria-label={title}
          onClick={onOpen}
        >
          {body}
        </button>
        {tip}
      </div>
    );
  return (
    <div className={cn(CHIP, error && "border-destructive/50")} {...common}>
      {body}
      {tip}
      {onRemove ? (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground -mr-1 ml-auto rounded p-0.5"
          aria-label={t.removeAttachment()}
          title={t.removeAttachment()}
          onClick={onRemove}
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}


export function MessageAttachments({ items }: { items: AttachmentRef[] }) {
  useLocale();
  const { sessionId, openArtifact } = useAssistantActions();

  const office = useOpenOfficeAttachment();
  const download = (item: AttachmentRef) => async () => {
    try {
      const blob = await assistantSessions.attachmentRaw(sessionId!, item.id!);
      await saveToDownloadCenter(blob, item.name, item.mediaType);
    } catch (error) {
      toast.error(
        t.attachmentDownloadFailed(error instanceof Error ? error.message : String(error)),
      );
    }
  };
  return (
    <div className="ml-auto flex flex-wrap justify-end gap-1.5" data-slot="message-attachments">
      {items.map((item, index) => (
        <AttachmentChip
          key={item.id ?? index}
          name={item.name}
          size={item.size}
          kind={item.kind}
          thumbnail={item.thumbnail}
          generated={item.source === "generated"}
          onOpen={
            sessionId && item.id
              ? openArtifact && editableOnline(item.name)
                ? () => void office.open(sessionId, { id: item.id!, name: item.name }, openArtifact)
                : download(item)
              : undefined
          }
          openLabel={openArtifact && editableOnline(item.name) ? ot.editOnline() : undefined}
          busy={office.busy === item.id ? ot.openingOffice() : undefined}
        />
      ))}
    </div>
  );
}


export function AddAttachmentButton({ disabled }: { disabled?: boolean }) {
  const { openFileDialog } = usePromptInputAttachments();
  return (
    <PromptInputButton
      aria-label={t.addAttachment()}
      title={t.addAttachment()}
      disabled={disabled}
      onClick={openFileDialog}
      data-slot="add-attachment"
    >
      <Plus className="size-4" />
    </PromptInputButton>
  );
}
