"use client";

import { Pencil, X } from "lucide-react";
import { History, Plus, Trash2 } from "@/components/icons/animated";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PromptEditor } from "@/components/assistant-settings/prompt-editor";
import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { UserRef } from "@/components/user-ref";
import type { MemoryBinding, MemoryOut, MemorySource, PromptState } from "@/lib/assistant.gen";
import {
  MEMORY_LIMITS,
  bindingState,
  serverBindingState,
  sourceLabel,
  staleSince,
  validateWork,
} from "@/lib/assistant/memory";
import {
  useDeleteMemory,
  useDismissMemoryNotice,
  useEnableMemory,
  useMemories,
  useMemoryVersions,
  useRollbackMemory,
  useSaveGeneral,
  useSaveWork,
} from "@/lib/assistant/memory-hooks";
import { t } from "@/lib/assistant/text";
import { useCodeResources } from "@/lib/code-change";
import { confirmDialog } from "@/lib/confirm";


function SourceText({ source }: { source: MemorySource }) {
  if (source.via !== "admin") return <>{sourceLabel(source)}</>;
  const [before, after] = t.memorySourceAdmin("\u0001").split("\u0001");
  return (
    <>
      {before}
      <UserRef id={source.actor_id} />
      {after}
    </>
  );
}

type Kind = MemoryBinding["kind"];
const KINDS: Kind[] = ["model", "dataset", "workflow", "dashboard", "chart"];
const kindName = (kind: string) =>
  ({
    model: t.kindModel(),
    dataset: t.kindDataset(),
    workflow: t.kindWorkflow(),
    dashboard: t.kindDashboard(),
    chart: t.kindChart(),
  })[kind] ?? kind;


const bindingLabel = (state: string | undefined) =>
  state === "retired"
    ? t.memoryBindingRetired()
    : state === "missing"
      ? t.memoryBindingMissing()
      : undefined;


function generalState(general: MemoryOut | null | undefined): PromptState {
  return {
    version: general?.version ?? 0,
    body: general?.body ?? "",
    note: "",
    created_by: general?.source.actor_id ?? "",
    created_at: general?.updated_at ?? null,
    limit: MEMORY_LIMITS.general,
  };
}


export function MemoryTab() {
  const memories = useMemories();
  const saveGeneral = useSaveGeneral();
  const enable = useEnableMemory();
  const remove = useDeleteMemory();
  const { current } = useSpace();
  const resources = useCodeResources();

  const [editing, setEditing] = useState<MemoryOut | "new" | null>(null);
  const [history, setHistory] = useState<MemoryOut | null>(null);
  const dismiss = useDismissMemoryNotice();
  const notice = memories.data?.notice;

  useEffect(() => {
    if (notice && !dismiss.isPending) dismiss.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice?.at]);

  if (memories.isPending) return <Skeleton className="h-40 w-full" />;
  if (!memories.data) return null;
  const { general, work, enabled } = memories.data;

  const listFor = (binding: MemoryBinding) =>
    binding.space_id === current?.id ? resources.data : undefined;

  const deleteNote = async (note: MemoryOut) => {
    const ok = await confirmDialog({
      title: t.memoryDeleteTitle(note.title),
      description: t.memoryDeleteBody(),
      confirmLabel: t.delete(),
      destructive: true,
    });
    if (ok) remove.mutate(note.id, { onError: (e) => toast.error(e.message) });
  };

  return (
    <div className="max-w-3xl space-y-5" data-slot="memory-tab">
      <p className="text-muted-foreground text-sm">{t.memoryHint()}</p>
      {!enabled ? (
        <Alert>
          <AlertDescription>{t.memoryDisabledByAdmin()}</AlertDescription>
        </Alert>
      ) : null}

      <section className="space-y-2" data-slot="general-note">
        <p className="text-sm font-medium">{t.generalNote()}</p>
        <p className="text-muted-foreground text-xs">{t.generalNoteHint()}</p>
        <PromptEditor
          label={t.generalNote()}
          state={generalState(general)}
          requireNote={false}
          saving={saveGeneral.isPending}
          onSave={(body) =>
            saveGeneral.mutate(
              { body, note: "" },
              {
                onSuccess: (saved) => toast.success(t.savedAsVersion(saved.version)),
                onError: (e) => toast.error(e.message),
              },
            )
          }
        />
      </section>

      <section className="space-y-2" data-slot="work-notes">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium">{t.workNotes()}</p>
            <p className="text-muted-foreground text-xs">{t.workNotesHint()}</p>
          </div>
          <Button type="button" size="sm" onClick={() => setEditing("new")}>
            <Plus /> {t.newWorkNote()}
          </Button>
        </div>
        {work.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t.noWorkNotes()}</p>
        ) : null}
        <ul className="divide-y rounded-md border">
          {work.map((note) => (
            <li key={note.id} className="flex items-start gap-3 p-3" data-memory={note.title}>
              <Switch
                aria-label={t.enableWorkNote(note.title)}
                checked={note.enabled}
                disabled={enable.isPending}
                onCheckedChange={(on) =>
                  enable.mutate(
                    { id: note.id, enabled: on },
                    { onError: (e) => toast.error(e.message) },
                  )
                }
              />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-medium">
                  {note.title}{" "}
                  <span className="text-muted-foreground text-xs font-normal">
                    {t.versionN(note.version)} · <SourceText source={note.source} /> ·{" "}
                    {note.use_count ? t.memoryUsedCount(note.use_count) : t.memoryNeverUsed()}
                    {note.last_used_at
                      ? ` · ${t.memoryLastUsed(new Date(note.last_used_at).toLocaleDateString())}`
                      : ""}
                  </span>
                </p>
                {staleSince(note) ? (
                  <p className="text-warning-foreground text-xs" data-slot="memory-stale">
                    {t.memoryStale()}
                  </p>
                ) : null}
                <p className="text-muted-foreground line-clamp-2 text-xs">{note.description}</p>
                {note.bindings.length ? (
                  <div className="flex flex-wrap gap-1">
                    {note.bindings.map((binding) => {
                      const label = bindingLabel(
                        serverBindingState(binding, note.stale_bindings) ??
                          bindingState(binding, listFor(binding)),
                      );
                      return (
                        <Badge
                          key={`${binding.space_id}:${binding.kind}:${binding.code}`}
                          variant={label ? "destructive" : "secondary"}
                          title={label}
                          data-missing={label ? true : undefined}
                        >
                          {kindName(binding.kind)} {binding.code}
                          {label ? ` · ${label}` : ""}
                        </Badge>
                      );
                    })}
                  </div>
                ) : null}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`${t.memoryVersions()}：${note.title}`}
                title={t.memoryVersions()}
                onClick={() => setHistory(note)}
              >
                <History className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`${t.edit()}：${note.title}`}
                title={t.edit()}
                onClick={() => setEditing(note)}
              >
                <Pencil className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`${t.delete()}：${note.title}`}
                title={t.delete()}
                onClick={() => void deleteNote(note)}
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      </section>

      {editing ? (
        <WorkNoteDialog
          key={editing === "new" ? "new" : editing.id}
          note={editing === "new" ? null : editing}
          spaceId={current?.id ?? null}
          resources={resources.data}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {history ? <VersionsDialog note={history} onClose={() => setHistory(null)} /> : null}
    </div>
  );
}

function WorkNoteDialog({
  note,
  spaceId,
  resources,
  onClose,
}: {
  note: MemoryOut | null;
  spaceId: string | null;
  resources: { kind: string; code: string }[] | undefined;
  onClose: () => void;
}) {
  const save = useSaveWork();
  const [title, setTitle] = useState(note?.title ?? "");
  const [description, setDescription] = useState(note?.description ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [bindings, setBindings] = useState<MemoryBinding[]>(note?.bindings ?? []);
  const [kind, setKind] = useState<Kind>("model");
  const [code, setCode] = useState("");
  const problems = validateWork({ title, description, body });
  const choices = resources?.filter((r) => r.kind === kind).map((r) => r.code) ?? [];

  const addBinding = () => {
    if (!spaceId || !code.trim()) return;
    const next = { space_id: spaceId, kind, code: code.trim() };
    if (
      !bindings.some((b) => b.space_id === next.space_id && b.kind === kind && b.code === next.code)
    ) {
      setBindings([...bindings, next]);
    }
    setCode("");
  };
  const submit = () =>
    save.mutate(
      { id: note?.id ?? null, payload: { title, description, body, bindings, note: "" } },
      {
        onSuccess: (saved) => {
          toast.success(t.savedAsVersion(saved.version));
          onClose();
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{note ? t.editWorkNote() : t.newWorkNote()}</DialogTitle>
          <DialogDescription>{t.workNotesHint()}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="memory-title">{t.memoryTitle()}</Label>
            <Input id="memory-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="memory-description">{t.memoryDescription()}</Label>
            <Input
              id="memory-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <p className="text-muted-foreground text-xs">{t.memoryDescriptionHint()}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="memory-body">{t.memoryBody()}</Label>
            <Textarea
              id="memory-body"
              rows={8}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t.memoryBindings()}</p>
            <p className="text-muted-foreground text-xs">{t.memoryBindingsHint()}</p>
            <div className="flex flex-wrap gap-1">
              {bindings.map((binding) => {
                const label = bindingLabel(
                  serverBindingState(binding, note?.stale_bindings) ??
                    bindingState(binding, binding.space_id === spaceId ? resources : undefined),
                );
                return (
                  <Badge
                    key={`${binding.space_id}:${binding.kind}:${binding.code}`}
                    variant={label ? "destructive" : "secondary"}
                  >
                    {kindName(binding.kind)} {binding.code}
                    {label ? ` · ${label}` : ""}
                    <button
                      type="button"
                      aria-label={`${t.removeBinding()}：${binding.code}`}
                      className="ml-1"
                      onClick={() => setBindings(bindings.filter((b) => b !== binding))}
                    >
                      <X className="size-3" />
                    </button>
                  </Badge>
                );
              })}
            </div>
            {spaceId ? (
              <div className="flex items-end gap-2">
                <div className="space-y-1">
                  <Label>{t.memoryKind()}</Label>
                  <Select value={kind} onValueChange={(value) => setKind(value as Kind)}>
                    <SelectTrigger className="w-36" aria-label={t.memoryKind()}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {KINDS.map((k) => (
                        <SelectItem key={k} value={k}>
                          {kindName(k)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex-1 space-y-1">
                  <Label htmlFor="memory-code">{t.memoryCode()}</Label>
                  <Input
                    id="memory-code"
                    list="memory-code-choices"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <datalist id="memory-code-choices">
                    {choices.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={addBinding}>
                  <Plus /> {t.memoryAddBinding()}
                </Button>
              </div>
            ) : null}
          </div>
          {problems.length ? (
            <ul className="text-destructive list-disc pl-5 text-xs">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t.cancel()}
          </Button>
          <Button type="button" disabled={problems.length > 0 || save.isPending} onClick={submit}>
            {t.saveAsNewVersion()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VersionsDialog({ note, onClose }: { note: MemoryOut; onClose: () => void }) {
  const versions = useMemoryVersions(note.id);
  const rollback = useRollbackMemory();
  const restore = async (version: number) => {
    const ok = await confirmDialog({
      title: t.rollbackConfirmTitle(version),
      description: t.rollbackConfirmBody(),
      confirmLabel: t.rollbackAction(),
    });
    if (!ok) return;
    rollback.mutate(
      { id: note.id, version },
      {
        onSuccess: (saved) => {
          toast.success(t.savedAsVersion(saved.version));
          onClose();
        },
        onError: (e) => toast.error(e.message),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t.memoryVersions()}：{note.title}
          </DialogTitle>
          <DialogDescription>{t.rollbackConfirmBody()}</DialogDescription>
        </DialogHeader>
        {versions.isPending ? <Skeleton className="h-24 w-full" /> : null}
        <ul className="divide-y rounded-md border">
          {versions.data?.map((version) => (
            <li key={version.version} className="space-y-1 p-3" data-version={version.version}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {t.versionN(version.version)}{" "}
                  <span className="text-muted-foreground text-xs font-normal">
                    <SourceText source={version.source} /> ·{" "}
                    {new Date(version.created_at).toLocaleString()}
                    {version.note ? ` · ${version.note}` : ""}
                  </span>
                </p>
                {version.version !== note.version ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={rollback.isPending}
                    onClick={() => void restore(version.version)}
                  >
                    {t.rollbackToThis()}
                  </Button>
                ) : null}
              </div>
              {version.source.session_id ? (
                <Link
                  href={`/ai?session=${version.source.session_id}`}
                  className="text-primary text-xs underline-offset-2 hover:underline"
                >
                  {t.memoryOpenSession()}
                </Link>
              ) : null}
              <pre className="bg-muted max-h-40 overflow-auto rounded p-2 text-xs whitespace-pre-wrap">
                {version.body}
              </pre>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
