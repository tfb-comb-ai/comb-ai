"use client";

import { ArrowLeft, FileJson, FileText, Hash, MoreHorizontal, Pencil, Share2 } from "lucide-react";
import { Copy } from "@/components/icons/animated";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { ShareDialog } from "@/components/assistant/share-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/i18n/provider";
import { copyToClipboard } from "@/lib/assistant/clipboard";
import { t } from "@/lib/assistant/text";






async function copySessionId(sessionId: string | null) {
  if (sessionId && (await copyToClipboard(sessionId))) toast.success(t.sessionIdCopied());
}

export function ConversationHeader({
  title,
  sessionId,
  hasMessages,
  busy,
  onBack,
  backLabel,
  onRename,
  onCopyAll,
  onExportMarkdown,
  onExportJson,
  extra,
  leading,
}: {
  title: string | null;
  sessionId: string | null;
  hasMessages: boolean;

  busy: boolean;
  onBack?: () => void;
  backLabel?: string;
  onRename: (title: string) => void;
  onCopyAll: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;

  extra?: React.ReactNode;

  leading?: React.ReactNode;
}) {
  const { locale: uiLocale } = useLocale();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [shareOpen, setShareOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const settled = useRef(false);
  const shown = title || t.newChat();

  useEffect(() => {
    if (renaming) input.current?.select();
  }, [renaming]);

  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    setRenaming(false);
    const next = draft.trim();
    if (save && next && next !== title) onRename(next);
  };

  return (
    <header
      className="mb-2 flex shrink-0 items-center gap-1 border-b pb-2"
      data-slot="conversation-header"
    >
      {leading}
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={backLabel}
          title={backLabel}
          data-slot="conversation-back"
          onClick={onBack}
        >
          <ArrowLeft className="size-4" />
        </Button>
      ) : null}
      {renaming ? (
        <Input
          ref={input}
          value={draft}
          aria-label={t.sessionName()}
          className="h-8 min-w-0 flex-1"
          maxLength={120}
          data-slot="conversation-title-input"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") finish(true);
            if (event.key === "Escape") finish(false);
          }}
        />
      ) : sessionId ? (
        <button
          type="button"
          title={shown}
          data-slot="conversation-title"
          className="group/title hover:bg-accent flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-sm font-medium"
          onClick={() => {
            settled.current = false;
            setDraft(title ?? "");
            setRenaming(true);
          }}
        >
          <span className="truncate">{shown}</span>
          <span className="sr-only">{t.rename()}</span>
          <Pencil
            aria-hidden
            className="text-muted-foreground size-3 shrink-0 opacity-0 group-hover/title:opacity-100 group-focus-visible/title:opacity-100 max-md:opacity-100"
          />
        </button>
      ) : (
        <span
          title={shown}
          data-slot="conversation-title"
          className="min-w-0 flex-1 truncate px-2 text-sm font-medium"
        >
          {shown}
        </span>
      )}
      {extra}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t.moreActions()}
            title={t.moreActions()}
            data-slot="conversation-menu"
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-56">
          <DropdownMenuItem disabled={!hasMessages} onSelect={onCopyAll}>
            <Copy /> {t.copyConversation()}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!sessionId}
            onSelect={() => void copySessionId(sessionId)}
            data-slot="copy-session-id"
          >
            <Hash /> {t.copySessionId()}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!hasMessages} onSelect={onExportMarkdown}>
            <FileText /> {t.exportMarkdown()}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!hasMessages} onSelect={onExportJson}>
            <FileJson /> {t.exportOpenAiJson()}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!hasMessages || busy || !sessionId}
            onSelect={() => setShareOpen(true)}
          >
            <Share2 /> {t.shareButton()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {shareOpen && sessionId ? (
        <ShareDialog sessionId={sessionId} onClose={() => setShareOpen(false)} />
      ) : null}
    </header>
  );
}
