"use client";

import { UserRef } from "@/components/user-ref";
import { Trash2 } from "@/components/icons/animated";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import type { MemoryOut } from "@/lib/assistant.gen";
import {
  useEditMemberMemory,
  useMemberMemories,
  useMemberMemory,
} from "@/lib/assistant/admin-hooks";
import { sourceLabel } from "@/lib/assistant/memory";
import { t } from "@/lib/assistant/text";
import { confirmDialog } from "@/lib/confirm";


export function MemberMemoryTab() {
  useLocale();
  const members = useMemberMemories();

  const [opened, setOpened] = useState<{ owner: string; key: string } | null>(null);

  return (
    <div className="max-w-3xl space-y-3" data-slot="member-memory-tab">
      <p className="text-muted-foreground text-sm">{t.memberMemoryHint()}</p>
      {members.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {members.data?.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.memberMemoryEmpty()}</p>
      ) : null}
      <ul className="divide-y rounded-md border">
        {members.data?.map((member) => (
          <li
            key={member.owner_id}
            className="flex items-center gap-3 p-3"
            data-member={member.owner_id}
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                <UserRef id={member.owner_id} />
              </p>
              <p className="text-muted-foreground text-xs">
                {member.general_version
                  ? t.memberGeneralVersion(member.general_version)
                  : t.memberNoGeneral()}{" "}
                · {t.memberWorkCount(member.work_count)} ·{" "}
                {new Date(member.updated_at).toLocaleString()}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setOpened({ owner: member.owner_id, key: crypto.randomUUID() })}
            >
              {t.memberMemoryView()}
            </Button>
          </li>
        ))}
      </ul>
      {opened ? (
        <MemberMemoryDialog
          key={opened.key}
          owner={opened.owner}
          openKey={opened.key}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </div>
  );
}

function MemberMemoryDialog({
  owner,
  openKey,
  onClose,
}: {
  owner: string;
  openKey: string;
  onClose: () => void;
}) {
  const memory = useMemberMemory(owner, openKey);
  const edit = useEditMemberMemory(owner, openKey);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const onError = (e: Error) => toast.error(e.message);
  const saved = (version: number | undefined) => toast.success(t.savedAsVersion(version ?? ""));
  const bodyOf = (id: string, current: string) => drafts[id] ?? current;
  const setDraft = (id: string, text: string) => setDrafts((d) => ({ ...d, [id]: text }));
  const clear = (id: string) =>
    setDrafts((d) => {
      const next = { ...d };
      delete next[id];
      return next;
    });

  const remove = async (note: MemoryOut) => {
    const ok = await confirmDialog({
      title: t.memoryDeleteTitle(note.title),
      description: t.memoryDeleteBody(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (ok) edit.mutate({ kind: "delete", note }, { onError });
  };

  const general = memory.data?.general;
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.memberMemoryOf(owner)}</DialogTitle>
          <DialogDescription>{t.memberMemoryHint()}</DialogDescription>
        </DialogHeader>
        {memory.isPending ? <Skeleton className="h-40 w-full" /> : null}
        {memory.data ? (
          <div className="space-y-4">
            <section className="space-y-1" data-slot="member-general">
              <p className="text-sm font-medium">
                {t.generalNote()}{" "}
                {general ? (
                  <span className="text-muted-foreground text-xs font-normal">
                    {t.versionN(general.version)} · {sourceLabel(general.source)}
                  </span>
                ) : null}
              </p>
              <Textarea
                aria-label={t.generalNote()}
                rows={4}
                value={bodyOf("general", general?.body ?? "")}
                onChange={(e) => setDraft("general", e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                disabled={drafts.general === undefined || edit.isPending}
                onClick={() =>
                  edit.mutate(
                    { kind: "general", body: drafts.general ?? "" },
                    {
                      onSuccess: (result) => {
                        clear("general");
                        saved(result.saved?.version);
                      },
                      onError,
                    },
                  )
                }
              >
                {t.saveAsNewVersion()}
              </Button>
            </section>
            <section className="space-y-2">
              <p className="text-sm font-medium">{t.workNotes()}</p>
              {memory.data.work.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t.noWorkNotes()}</p>
              ) : null}
              {memory.data.work.map((note) => (
                <div
                  key={note.id}
                  className="space-y-1 rounded-md border p-3"
                  data-memory={note.title}
                >
                  <div className="flex items-center gap-2">
                    <Switch
                      aria-label={t.enableWorkNote(note.title)}
                      checked={note.enabled}
                      disabled={edit.isPending}
                      onCheckedChange={(enabled) =>
                        edit.mutate({ kind: "enabled", note, enabled }, { onError })
                      }
                    />
                    <p className="min-w-0 flex-1 text-sm font-medium">
                      {note.title}{" "}
                      <span className="text-muted-foreground text-xs font-normal">
                        {t.versionN(note.version)} · {sourceLabel(note.source)}
                      </span>
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${t.delete()}：${note.title}`}
                      title={t.delete()}
                      onClick={() => void remove(note)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  <p className="text-muted-foreground text-xs">{note.description}</p>
                  {note.stale_bindings?.length ? (
                    <div className="flex flex-wrap gap-1" data-slot="memory-stale-bindings">
                      {note.stale_bindings.map((b) => (
                        <Badge key={`${b.space_id}:${b.kind}:${b.code}`} variant="destructive">
                          {b.code} ·{" "}
                          {b.status === "retired"
                            ? t.memoryBindingRetired()
                            : t.memoryBindingMissing()}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                  <Textarea
                    aria-label={`${t.memoryBody()}：${note.title}`}
                    rows={4}
                    value={bodyOf(note.id, note.body)}
                    onChange={(e) => setDraft(note.id, e.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={drafts[note.id] === undefined || edit.isPending}
                    onClick={() =>
                      edit.mutate(
                        { kind: "work", note, body: drafts[note.id] ?? note.body },
                        {
                          onSuccess: (result) => {
                            clear(note.id);
                            saved(result.saved?.version);
                          },
                          onError,
                        },
                      )
                    }
                  >
                    {t.saveAsNewVersion()}
                  </Button>
                </div>
              ))}
            </section>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
