"use client";






import { useQuery } from "@tanstack/react-query";
import { GripVertical, FolderPlus, Plus, Trash2, X } from "lucide-react";
import { useMemo, useState, type DragEvent } from "react";
import { toast } from "sonner";

import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UserPicker } from "@/components/user-picker";
import { fromOption } from "@/lib/person-match";
import { Checkbox } from "@/components/ui/checkbox";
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
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import type {
  LibraryItem,
  LibraryPage,
  PortalAudienceCheck,
  PortalAudienceOptions,
} from "@/lib/contracts.gen";
import {
  buildTree,
  planMove,
  portalApi,
  useInvalidatePortal,
  useMaintainTree,
  type Audience,
  type PortalNode,
  type TreeNode,
} from "@/lib/portal";
import { pt } from "@/lib/portal-text";
import { cn } from "@/lib/utils";

import { KindTile } from "./parts";


export function blockedCheck(error: unknown): PortalAudienceCheck | null {
  if (error instanceof ApiError && error.status === 409 && error.params?.check)
    return error.params.check as PortalAudienceCheck;
  return null;
}

export function Maintain({ onDone }: { onDone: () => void }) {
  const { spaces, current } = useSpace();
  const mine = spaces.filter((s) => !s.archived && s.permissions.includes("portal.edit"));
  const [spaceId, setSpaceId] = useState<string | undefined>(
    mine.find((s) => s.id === current?.id)?.id ?? mine[0]?.id,
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold">{pt.maintain()}</h1>
            <p className="text-muted-foreground text-sm">{pt.maintainHint()}</p>
          </div>
          <Select value={spaceId} onValueChange={setSpaceId}>
            <SelectTrigger className="w-56" aria-label={pt.space()}>
              <SelectValue placeholder={pt.space()} />
            </SelectTrigger>
            <SelectContent>
              {mine.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={onDone} data-slot="portal-maintain-done">
            {pt.done()}
          </Button>
        </div>
        {spaceId ? (
          <MaintainSpace key={spaceId} spaceId={spaceId} />
        ) : (
          <p className="text-muted-foreground text-sm">{pt.noMaintainSpace()}</p>
        )}
      </div>
    </div>
  );
}

type Drop = { id: string; parent: string | null; position: number };

function MaintainSpace({ spaceId }: { spaceId: string }) {
  const tree = useMaintainTree(spaceId);
  const invalidate = useInvalidatePortal();
  const nodes = useMemo(() => tree.data?.nodes ?? [], [tree.data?.nodes]);
  const roots = useMemo(() => buildTree(nodes), [nodes]);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [newSection, setNewSection] = useState<{ parent: string | null } | null>(null);
  const [fromFolders, setFromFolders] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [hint, setHint] = useState<Drop | null>(null);
  const options = useQuery({
    queryKey: ["portal-audience-options", spaceId],
    queryFn: () =>
      api.get<PortalAudienceOptions>(
        `/spaces/${encodeURIComponent(spaceId)}/portal/audience-options`,
      ),
  });

  const move = async (drop: Drop) => {
    const plan = planMove(nodes, drop.id, drop.parent, drop.position);
    if (!plan) return;
    try {
      await portalApi.move(spaceId, drop.id, plan);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
    await invalidate();
  };

  const remove = async (node: PortalNode) => {
    const ok = await confirmDialog({
      title:
        node.kind === "section"
          ? pt.deleteSectionTitle(node.title)
          : pt.removeItemTitle(node.title),
      description: node.kind === "section" ? pt.deleteSectionBody() : pt.removeItemBody(),
      confirmLabel: node.kind === "section" ? pt.delete() : pt.remove(),
      destructive: true,
    });
    if (!ok) return;
    await portalApi.remove(spaceId, node.id).catch((error: Error) => toast.error(error.message));
    if (selected === node.id) setSelected(null);
    await invalidate();
  };

  const onDragOver = (event: DragEvent, node: TreeNode, siblings: TreeNode[]) => {
    if (!dragging) return;
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = (event.clientY - box.top) / box.height;
    const index = siblings.findIndex((n) => n.id === node.id);

    const next: Drop =
      node.kind === "section" && ratio > 0.3 && ratio < 0.7
        ? { id: dragging, parent: node.id, position: node.children.length }
        : { id: dragging, parent: node.parent_id, position: ratio < 0.5 ? index : index + 1 };
    if (JSON.stringify(next) !== JSON.stringify(hint)) setHint(next);
  };

  const renderLevel = (level: TreeNode[]) => (
    <ul className="flex flex-col gap-1">
      {level.map((node) => {
        const into = hint?.parent === node.id && hint.id !== node.id;
        const before =
          hint && hint.parent === node.parent_id && level[hint.position]?.id === node.id;
        return (
          <li key={node.id} style={{ marginLeft: `${(node.depth - 1) * 20}px` }}>
            {before ? <div className="bg-primary mb-1 h-0.5 rounded" /> : null}
            <div
              draggable
              data-portal-row={node.id}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", node.id);
                setDragging(node.id);
              }}
              onDragEnd={() => {
                setDragging(null);
                setHint(null);
              }}
              onDragOver={(event) => onDragOver(event, node, level)}
              onDrop={(event) => {
                event.preventDefault();
                const drop = hint;
                setDragging(null);
                setHint(null);
                if (drop) void move(drop);
              }}
              onClick={() => setSelected(node.id)}
              className={cn(
                "bg-card hover:border-primary/40 flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-sm",
                selected === node.id && "border-primary ring-primary/30 ring-2",
                into && "bg-primary/5 border-primary border-dashed",
                dragging === node.id && "opacity-50",
              )}
            >
              <GripVertical className="text-muted-foreground size-4 shrink-0 cursor-grab" />
              {node.kind === "item" ? (
                <KindTile node={node} className="size-6 [&_svg]:size-3.5" />
              ) : null}
              <span
                className={cn("min-w-0 flex-1 truncate", node.kind === "section" && "font-medium")}
              >
                {node.title}
              </span>
              <AudienceBadge audience={node.audience} options={options.data} />
              {node.unreachable ? (
                <Badge
                  variant="outline"
                  className="border-amber-500/50 text-amber-700 dark:text-amber-400"
                >
                  {pt.unreachable(node.unreachable)}
                </Badge>
              ) : null}
              {node.kind === "item" && node.report && !node.report.live ? (
                <Badge variant="outline">{pt.offline()}</Badge>
              ) : null}
              {node.kind === "section" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7"
                  data-slot="portal-add-report"
                  onClick={(event) => {
                    event.stopPropagation();
                    setAdding(node.id);
                  }}
                >
                  <Plus className="size-3.5" />
                  {pt.addReport()}
                </Button>
              ) : null}
              {node.kind === "section" && node.depth < 3 ? (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  title={pt.newSubsection()}
                  aria-label={pt.newSubsection()}
                  onClick={(event) => {
                    event.stopPropagation();
                    setNewSection({ parent: node.id });
                  }}
                >
                  <FolderPlus className="size-3.5" />
                </Button>
              ) : null}
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label={node.kind === "section" ? pt.delete() : pt.remove()}
                onClick={(event) => {
                  event.stopPropagation();
                  void remove(node);
                }}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
            {node.children.length ? <div className="mt-1">{renderLevel(node.children)}</div> : null}
          </li>
        );
      })}
      {hint &&
      dragging &&
      hint.position >= level.length &&
      level[0] &&
      hint.parent === level[0].parent_id ? (
        <div className="bg-primary h-0.5 rounded" />
      ) : null}
    </ul>
  );

  const current = nodes.find((n) => n.id === selected);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => setNewSection({ parent: null })}
            data-slot="portal-new-section"
          >
            <Plus className="size-4" />
            {pt.newSection()}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setFromFolders(true)}>
            <FolderPlus className="size-4" />
            {pt.fromFolders()}
          </Button>
        </div>
        {tree.isPending ? null : roots.length ? (
          renderLevel(roots)
        ) : (
          <p className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-sm">
            {pt.maintainEmpty()}
          </p>
        )}
      </div>
      <aside className="flex flex-col gap-3">
        {current ? (
          <NodeEditor
            key={current.id + current.revision}
            spaceId={spaceId}
            node={current}
            options={options.data}
          />
        ) : (
          <p className="text-muted-foreground rounded-md border p-4 text-sm">{pt.pickNode()}</p>
        )}
        <Alert>
          <AlertDescription className="text-xs">{pt.listedNotOpen()}</AlertDescription>
        </Alert>
      </aside>
      {adding ? (
        <AddReportDialog spaceId={spaceId} parentId={adding} onClose={() => setAdding(null)} />
      ) : null}
      {newSection ? (
        <NewSectionDialog
          spaceId={spaceId}
          parentId={newSection.parent}
          onClose={() => setNewSection(null)}
        />
      ) : null}
      {fromFolders ? (
        <FromFoldersDialog spaceId={spaceId} onClose={() => setFromFolders(false)} />
      ) : null}
    </div>
  );
}

function audienceText(audience: Audience | null | undefined, options?: PortalAudienceOptions) {
  if (audience == null) return pt.inherit();
  const name = (list: { id: string; name: string }[] | undefined, id = "") =>
    list?.find((o) => o.id === id)?.name ?? id;
  return audience
    .map((a) =>
      a.type === "everyone"
        ? pt.everyone()
        : a.type === "role"
          ? `${pt.role()}：${name(options?.roles, a.id)}`
          : a.type === "group"
            ? `${pt.group()}：${name(options?.groups, a.id)}`
            : name(options?.people, a.id),
    )
    .join("、");
}

function AudienceBadge({
  audience,
  options,
}: {
  audience: Audience | null | undefined;
  options?: PortalAudienceOptions;
}) {
  return (
    <Badge
      variant={audience == null ? "outline" : "secondary"}
      className="max-w-48 truncate font-normal"
    >
      {audienceText(audience, options)}
    </Badge>
  );
}


export function AudienceEditor({
  value,
  onChange,
  options,
}: {
  value: Audience | null;
  onChange: (value: Audience | null) => void;
  options?: PortalAudienceOptions;
}) {
  const add = (raw: string) => {
    const [type, id = ""] = raw.split(":") as [Audience[number]["type"], string?];
    const next = [...(value ?? []).filter((a) => !(a.type === type && a.id === id)), { type, id }];
    onChange(next as Audience);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 rounded-md border p-0.5">
        {[true, false].map((inherit) => (
          <Button
            key={String(inherit)}
            type="button"
            size="sm"
            variant={(value == null) === inherit ? "secondary" : "ghost"}
            aria-pressed={(value == null) === inherit}
            onClick={() => onChange(inherit ? null : (value ?? [{ type: "everyone", id: "" }]))}
          >
            {inherit ? pt.inheritParent() : pt.specify()}
          </Button>
        ))}
      </div>
      {value != null ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {value.map((entry) => (
            <Badge key={entry.type + entry.id} variant="secondary" className="gap-1 font-normal">
              {audienceText([entry], options)}
              <button
                type="button"
                aria-label={pt.remove()}
                onClick={() => onChange(value.filter((a) => a !== entry))}
              >
                <X className="size-3" />
              </button>
            </Badge>
          ))}
          <Select value="" onValueChange={add}>
            <SelectTrigger size="sm" className="h-7 w-28" aria-label={pt.addAudience()}>
              <SelectValue placeholder={pt.addAudience()} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="everyone:">{pt.everyone()}</SelectItem>
              <SelectGroup>
                <SelectLabel>{pt.role()}</SelectLabel>
                {options?.roles.map((r) => (
                  <SelectItem key={r.id} value={`role:${r.id}`}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectGroup>
              {options?.groups_enabled ? (
                <SelectGroup>
                  <SelectLabel>{pt.group()}</SelectLabel>
                  {options.groups.map((g) => (
                    <SelectItem key={g.id} value={`group:${g.id}`}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
            </SelectContent>
          </Select>

          <UserPicker
            value=""
            people={(options?.people ?? []).map(fromOption)}
            exclude={value.filter((a) => a.type === "user").map((a) => a.id ?? "")}
            onChange={(id) => add(`user:${id}`)}
            trigger={
              <Button type="button" size="xs" variant="outline" data-audience-person>
                {pt.person()}
              </Button>
            }
          />
        </div>
      ) : null}
      <p className="text-muted-foreground text-xs">{pt.narrowOnly()}</p>
    </div>
  );
}


export function UnreachableNotice({
  check,
  busy,
  onGrant,
  onAccept,
}: {
  check: PortalAudienceCheck;
  busy: boolean;
  onGrant: () => void;
  onAccept: () => void;
}) {
  const blocked = check.reports.filter((r) => r.blocked.length);
  const canGrant = blocked.every((r) => r.can_grant);
  const modelOnly = check.reports.filter((r) => r.model_blocked?.length);
  return (
    <div
      data-slot="portal-unreachable"
      className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-50 p-3 text-sm dark:bg-amber-950/30"
    >
      {blocked.map((r) => (
        <p key={r.file_id}>
          {pt.blockedPeople(r.name, r.blocked.length, check.audience_size)}{" "}
          <span className="text-muted-foreground">
            {r.blocked
              .slice(0, 6)
              .map((p) => p.name)
              .join("、")}
            {r.blocked.length > 6 ? "…" : ""}
          </span>
        </p>
      ))}
      {modelOnly.map((r) => (
        <p key={"m" + r.file_id} className="text-muted-foreground text-xs">
          {pt.modelBlocked(r.model_blocked?.length ?? 0, (r.models ?? []).join("、"))}
        </p>
      ))}
      {blocked.length ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !canGrant}
            onClick={onGrant}
            data-slot="portal-grant"
          >
            {pt.grantView()}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={onAccept}
            data-slot="portal-accept"
          >
            {pt.addAnyway()}
          </Button>
          {!canGrant ? (
            <p className="text-muted-foreground w-full text-xs">{pt.needShare()}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function NodeEditor({
  spaceId,
  node,
  options,
}: {
  spaceId: string;
  node: PortalNode;
  options?: PortalAudienceOptions;
}) {
  const invalidate = useInvalidatePortal();
  const [title, setTitle] = useState(node.own_title);
  const [note, setNote] = useState(node.note);
  const [audience, setAudience] = useState<Audience | null>(node.audience ?? null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<PortalAudienceCheck | null>(null);
  const [error, setError] = useState("");
  const save = async (flags: { grant_view?: boolean; accept_unreachable?: boolean } = {}) => {
    setBusy(true);
    setError("");
    const changedAudience = JSON.stringify(audience) !== JSON.stringify(node.audience ?? null);
    try {
      await portalApi.patch(spaceId, node.id, {
        expected_revision: node.revision,
        title,
        note,
        ...(changedAudience ? (audience == null ? { inherit: true } : { audience }) : {}),
        ...flags,
      });
      setCheck(null);
      toast.success(pt.saved());
      await invalidate();
    } catch (failure) {
      const blocked = blockedCheck(failure);
      if (blocked) setCheck(blocked);
      else setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bg-card flex flex-col gap-3 rounded-lg border p-4" data-slot="portal-editor">
      <div className="flex items-center gap-2">
        {node.kind === "item" ? <KindTile node={node} /> : null}
        <div className="min-w-0">
          <div className="truncate font-medium">{node.title}</div>
          {node.report ? (
            <div className="text-muted-foreground truncate text-xs">{node.report.name}</div>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="portal-title">
          {node.kind === "item" ? pt.displayName() : pt.sectionName()}
        </Label>
        <Input
          id="portal-title"
          value={title}
          placeholder={node.report?.name}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="portal-note">{pt.note()}</Label>
        <Textarea
          id="portal-note"
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>{pt.whoSees()}</Label>
        <AudienceEditor value={audience} onChange={setAudience} options={options} />
      </div>
      {check ? (
        <UnreachableNotice
          check={check}
          busy={busy}
          onGrant={() => void save({ grant_view: true })}
          onAccept={() => void save({ accept_unreachable: true })}
        />
      ) : null}
      {error ? <p className="text-destructive text-sm">{error}</p> : null}
      <Button
        disabled={busy || (node.kind === "section" && !title.trim())}
        onClick={() => void save()}
      >
        {pt.save()}
      </Button>
    </div>
  );
}

function NewSectionDialog({
  spaceId,
  parentId,
  onClose,
}: {
  spaceId: string;
  parentId: string | null;
  onClose: () => void;
}) {
  const invalidate = useInvalidatePortal();
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await portalApi.create(spaceId, {
        kind: "section",
        title: title.trim(),
        parent_id: parentId,
      });
      await invalidate();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{parentId ? pt.newSubsection() : pt.newSection()}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-3"
        >
          <Input
            autoFocus
            aria-label={pt.sectionName()}
            placeholder={pt.sectionName()}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {pt.cancel()}
            </Button>
            <Button type="submit" disabled={busy || !title.trim()}>
              {pt.create()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddReportDialog({
  spaceId,
  parentId,
  onClose,
}: {
  spaceId: string;
  parentId: string;
  onClose: () => void;
}) {
  const invalidate = useInvalidatePortal();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<LibraryItem | null>(null);
  const [check, setCheck] = useState<PortalAudienceCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reports = useQuery({
    queryKey: ["portal-report-picker", spaceId, query],
    queryFn: ({ signal }) =>
      api.get<LibraryPage>(
        `/spaces/${encodeURIComponent(spaceId)}/files?` +
          new URLSearchParams({
            search: query,
            recursive: "true",
            limit: "30",
            offset: "0",
            trash: "false",
          }),
        signal,
      ),
  });
  const rows = (reports.data?.items ?? []).filter((item) => item.kind !== "folder");
  const submit = async (flags: { grant_view?: boolean; accept_unreachable?: boolean } = {}) => {
    if (!picked) return;
    setBusy(true);
    setError("");
    try {
      await portalApi.create(spaceId, {
        kind: "item",
        parent_id: parentId,
        ref: { type: "report", file_id: picked.id },
        ...flags,
      });
      await invalidate();
      toast.success(pt.added(picked.name));
      onClose();
    } catch (failure) {
      const blocked = blockedCheck(failure);
      if (blocked) setCheck(blocked);
      else setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{pt.addReport()}</DialogTitle>
          <DialogDescription>{pt.addReportHint()}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          aria-label={pt.searchReports()}
          placeholder={pt.searchReports()}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCheck(null);
          }}
        />
        <div className="max-h-72 overflow-y-auto rounded-md border" role="listbox">
          {rows.map((item) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={picked?.id === item.id}
              data-portal-pick={item.id}
              onClick={() => {
                setPicked(item);
                setCheck(null);
              }}
              className={cn(
                "hover:bg-accent flex w-full items-center gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0",
                picked?.id === item.id && "bg-accent",
              )}
            >
              <KindTile node={{ report: { kind: item.kind } } as PortalNode} className="size-6" />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
            </button>
          ))}
          {!reports.isPending && !rows.length ? (
            <p className="text-muted-foreground p-4 text-center text-sm">{pt.noResults()}</p>
          ) : null}
        </div>
        {check ? (
          <UnreachableNotice
            check={check}
            busy={busy}
            onGrant={() => void submit({ grant_view: true })}
            onAccept={() => void submit({ accept_unreachable: true })}
          />
        ) : null}
        {error ? <p className="text-destructive text-sm">{error}</p> : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {pt.cancel()}
          </Button>
          <Button
            disabled={!picked || busy || !!check}
            onClick={() => void submit()}
            data-slot="portal-add-confirm"
          >
            {pt.add()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FromFoldersDialog({ spaceId, onClose }: { spaceId: string; onClose: () => void }) {
  const invalidate = useInvalidatePortal();
  const folders = useQuery({
    queryKey: ["library-folders", spaceId],
    queryFn: () => api.get<LibraryItem[]>(`/spaces/${encodeURIComponent(spaceId)}/files/folders`),
  });
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const top = (folders.data ?? []).filter((f) => !f.parent_id);
  const submit = async () => {
    setBusy(true);
    try {
      await portalApi.fromFolders(spaceId, picked, null);
      await invalidate();
      onClose();
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{pt.fromFolders()}</DialogTitle>
          <DialogDescription>{pt.fromFoldersHint()}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {top.map((folder) => (
            <Label key={folder.id} className="flex items-center gap-2 font-normal">
              <Checkbox
                checked={picked.includes(folder.id)}
                onCheckedChange={(on) =>
                  setPicked((list) =>
                    on === true ? [...list, folder.id] : list.filter((id) => id !== folder.id),
                  )
                }
              />
              {folder.name}
            </Label>
          ))}
          {!folders.isPending && !top.length ? (
            <p className="text-muted-foreground text-sm">{pt.noFolders()}</p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {pt.cancel()}
          </Button>
          <Button disabled={busy || !picked.length} onClick={() => void submit()}>
            {pt.generate()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
