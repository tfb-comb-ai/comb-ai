"use client";










import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Ellipsis } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { ChatContextItem, FileSummary } from "@/lib/assistant.gen";
import { pinContext } from "@/lib/assistant/context-registry";
import { t } from "@/lib/assistant/text";
import { copyOfficeFile, isPinned, patchFile, syncFile } from "@/lib/office/api";
import { ot } from "@/lib/office/text";
import { st } from "@/lib/studio/text";
import type { AssetRef } from "@/lib/studio/tabs";

type Entry = {
  key: string;
  label: string;
  run: () => void;
  destructive?: boolean;

  apart?: boolean;
};

export type FileMenu = { entries: (id: string, label: string) => Entry[] };

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useFileMenu({
  files,
  askable,
  onDelete,
}: {

  files: FileSummary[];

  askable: (ref: AssetRef) => boolean;
  onDelete: (id: string, label: string) => void;
}): { menu: FileMenu; element: ReactNode } {
  const client = useQueryClient();
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);

  const addToChat = (file: FileSummary) => {
    if (!askable({ kind: "office", id: file.id })) {
      toast.info(st.viewOnlyHelp());
      return;
    }

    pinContext({
      kind: "office",
      id: `${file.id}@${file.latest_version}`,
      label: file.title,
      office: { artifact_id: file.id, version: file.latest_version, format: file.format },
    } as ChatContextItem);
    toast.success(st.tableAddedToChat(file.title));
  };
  const patch = async (id: string, change: { title?: string; pinned?: boolean }) => {
    try {
      syncFile(client, await patchFile(id, change));
      return true;
    } catch (error) {
      toast.error(st.fileActionFailed(), { description: reason(error) });
      return false;
    }
  };
  const copy = async (file: FileSummary) => {
    const pending = toast.loading(st.copyingFile());
    try {
      const detail = await copyOfficeFile(file, st.copyOfName(file.title));
      syncFile(client, detail);
      toast.success(st.fileCopied(detail.title));
    } catch (error) {
      toast.error(st.fileActionFailed(), { description: reason(error) });
    } finally {
      toast.dismiss(pending);
    }
  };
  const copyName = async (title: string) => {
    try {
      await navigator.clipboard.writeText(title);
      toast.success(t.copied());
    } catch {
      toast.error(t.copyFailed());
    }
  };

  const entries = (id: string, label: string): Entry[] => {
    const file = files.find((item) => item.id === id);
    if (!file) return [];
    const pinned = isPinned(file);
    return [
      { key: "chat", label: st.addFileToChat(), run: () => addToChat(file) },
      { key: "rename", label: t.rename(), run: () => setRenaming({ id, title: file.title }) },
      {
        key: "pin",
        label: pinned ? st.unpinFile() : st.pinFile(),
        run: () => void patch(id, { pinned: !pinned }),
      },
      { key: "copy", label: st.copyFile(), run: () => void copy(file) },
      { key: "copy-name", label: st.copyFileName(), run: () => void copyName(file.title) },
      {
        key: "delete",
        label: ot.deleteFile(),
        run: () => onDelete(id, label),
        destructive: true,
        apart: true,
      },
    ];
  };

  const element = renaming ? (
    <RenameDialog
      title={renaming.title}
      onClose={() => setRenaming(null)}
      onSave={async (title) => {
        if (title === renaming.title || (await patch(renaming.id, { title }))) setRenaming(null);
      }}
    />
  ) : null;
  return { menu: { entries }, element };
}

function RenameDialog({
  title,
  onClose,
  onSave,
}: {
  title: string;
  onClose: () => void;
  onSave: (title: string) => Promise<void>;
}) {
  useLocale();
  const [value, setValue] = useState(title);
  const [saving, setSaving] = useState(false);
  const next = value.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm" data-dialog="file-rename" aria-describedby={undefined}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!next || saving) return;
            setSaving(true);
            void onSave(next).finally(() => setSaving(false));
          }}
        >
          <DialogHeader>
            <DialogTitle>{st.renameFile()}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={value}
            maxLength={200}
            aria-label={st.renameFile()}
            onChange={(event) => setValue(event.target.value)}
            onFocus={(event) => event.target.select()}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {translate("common:cancel")}
            </Button>
            <Button type="submit" disabled={!next || saving}>
              {translate("common:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}


export function FileContextMenu({
  menu,
  id,
  label,
  children,
}: {
  menu: FileMenu;
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent data-slot="file-menu">
        {menu.entries(id, label).map((entry) => [
          entry.apart ? <ContextMenuSeparator key={`${entry.key}-sep`} /> : null,
          <ContextMenuItem
            key={entry.key}
            data-action={`file-${entry.key}`}
            variant={entry.destructive ? "destructive" : "default"}
            onSelect={entry.run}
          >
            {entry.label}
          </ContextMenuItem>,
        ])}
      </ContextMenuContent>
    </ContextMenu>
  );
}


export function FileMenuButton({
  menu,
  id,
  label,
  className,
}: {
  menu: FileMenu;
  id: string;
  label: string;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className={className}
          aria-label={`${t.moreActions()} · ${label}`}
          title={t.moreActions()}
          data-action="file-menu"
        >
          <Ellipsis className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-slot="file-menu">
        {menu.entries(id, label).map((entry) => [
          entry.apart ? <DropdownMenuSeparator key={`${entry.key}-sep`} /> : null,
          <DropdownMenuItem
            key={entry.key}
            data-action={`file-${entry.key}`}
            variant={entry.destructive ? "destructive" : "default"}
            onSelect={entry.run}
          >
            {entry.label}
          </DropdownMenuItem>,
        ])}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
