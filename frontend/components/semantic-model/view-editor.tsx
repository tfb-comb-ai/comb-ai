"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useRef, useState } from "react";
import { ChevronRight, MoreHorizontal, Settings2, Table2, X } from "lucide-react";
import { Trash2 } from "@/components/icons/animated";
import { Reveal } from "@/components/motion";
import type { SemanticModelDraft } from "@/lib/contracts.gen";
import {
  cubes,
  describeMember,
  IDENTIFIER,
  objects,
  readableSql,
  type NativeObject,
} from "@/lib/semantic-model";
import {
  defaultMultiViewModel,
  expandWildcard,
  suggestViewName,
  viewTree,
  writeView,
  type TreeNode,
} from "@/lib/semantic-view";
import { cubeLabel, displayName, groupByKind, type MemberKind } from "@/lib/view-columns";
import { t } from "@/lib/model-editor-text";
import { synonymHit, synonymsOf, withSynonyms } from "@/lib/member-synonyms";
import { SynonymsInput } from "@/components/semantic-model/synonyms-input";
import { cn } from "@/lib/utils";
import {
  KIND_LABEL,
  KindIcon,
  MEMBER_DRAG,
  type MemberDrag,
} from "@/components/semantic-model/view-kinds";
import { useViewWorkbench } from "@/components/semantic-model/view-workbench";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/animate-ui/components/radix/switch";
import { Textarea } from "@/components/ui/textarea";

const RELATIONSHIP: Record<string, string> = {
  get many_to_one() {
    return translate("host:m_90e4a2a6f194");
  },
  get one_to_many() {
    return translate("host:m_e019a8f8bfc7");
  },
  get one_to_one() {
    return translate("host:m_0cc998eed7dd");
  },
};
const MEMBER_KEYS = [
  ["dimensions", "dimension"],
  ["measures", "measure"],
  ["segments", "segment"],
] as const;

export type Member = {
  name: string;
  title: string;
  description: string;
  sql: string;
  kind?: MemberKind;
  technical: boolean;
  source?: NativeObject;
};

export function membersOf(cube: NativeObject | undefined): Member[] {
  return MEMBER_KEYS.flatMap(([key, kind]) =>
    objects(cube?.[key]).map((m) => ({
      name: String(m.name),
      title: typeof m.title === "string" ? m.title : "",
      description: typeof m.description === "string" ? m.description : "",
      sql: typeof m.sql === "string" ? m.sql : "",
      kind,
      technical: m.primary_key === true || String(m.name).startsWith("__"),
      source: m,
    })),
  );
}


export function MemberPreview({
  member,
  exposed,
}: {
  member: {
    name: string;
    title: string;
    description: string;
    sql: string;
    kind?: MemberKind;
    source?: NativeObject;
  };
  exposed?: string;
}) {
  const logic =
    member.source && member.kind !== "segment"
      ? describeMember(member.source, member.kind === "dimension" ? "dimensions" : "measures")
      : member.sql
        ? readableSql(member.sql)
        : "";
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-sm font-medium">{member.title || member.name}</span>
        <Badge variant={member.kind ? "outline" : "destructive"} className="ml-auto shrink-0">
          {KIND_LABEL[member.kind ?? "missing"]}
        </Badge>
      </div>
      {member.title && <p className="figure text-muted-foreground break-all">{member.name}</p>}
      {exposed && (
        <p>
          <span className="text-muted-foreground">{t.exposedAs()}：</span>
          <span className="figure break-all">{exposed}</span>
        </p>
      )}
      {logic && (
        <p className="break-all">
          <span className="text-muted-foreground">{t.compute()}：</span>
          {logic}
        </p>
      )}
      {member.sql && (
        <pre className="bg-muted max-h-40 overflow-auto rounded-md p-1.5 font-mono text-[11px] break-all whitespace-pre-wrap">
          {member.sql}
        </pre>
      )}
      {member.description && (
        <p className="break-all">
          <span className="text-muted-foreground">{t.description()}：</span>
          {member.description}
        </p>
      )}
    </div>
  );
}

function flatten(node: TreeNode, depth = 0): { node: TreeNode; depth: number }[] {
  return [{ node, depth }, ...node.children.flatMap((child) => flatten(child, depth + 1))];
}


function rootOptions(draft: SemanticModelDraft) {
  return cubes(draft)
    .map((cube) => {
      const name = String(cube.name);
      const reach = new Set(flatten(viewTree(draft, name)).map((item) => item.node.cube)).size - 1;
      return {
        name,
        label: cubeLabel({ name, title: typeof cube.title === "string" ? cube.title : undefined }),
        reach,
      };
    })
    .sort((a, b) => b.reach - a.reach);
}


function withView(
  draft: SemanticModelDraft,
  view: NativeObject | null,
  next: NativeObject,
): SemanticModelDraft {
  const raw = draft.native?.views;
  const views = Array.isArray(raw) ? raw : [];
  return {
    ...draft,
    native: {
      ...draft.native,
      views: view ? views.map((v) => (v === view ? next : v)) : [...views, next],
    },
  };
}

function RootSelect(p: {
  id: string;
  draft: SemanticModelDraft;
  value: string;
  disabled: boolean;
  onChange: (root: string) => void;

  exclude?: string[];
  placeholder?: string;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <Select value={p.value} onValueChange={p.onChange} disabled={p.disabled}>
      <SelectTrigger id={p.id} className="w-full">
        <SelectValue placeholder={p.placeholder ?? translate("host:m_0f2e21cce0ef")} />
      </SelectTrigger>
      <SelectContent>
        {rootOptions(p.draft)
          .filter(({ name }) => !p.exclude?.includes(name))
          .map(({ name, label, reach }) => (
            <SelectItem key={name} value={name}>
              <span>{label}</span>
              {label !== name && (
                <span className="figure text-muted-foreground ml-1.5 text-xs">{name}</span>
              )}
              <span className="text-muted-foreground ml-1.5 text-xs">
                {reach
                  ? translate("host:m_12e053602cdd", { v0: reach })
                  : translate("host:m_38b364db81a2")}
              </span>
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}





export function ViewSettingsDialog({
  open,
  onOpenChange,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRemove: () => void;
}) {
  const { locale: uiLocale } = useLocale();
  const wb = useViewWorkbench();

  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  if (!wb) return null;
  const { draft, view, model, roots, exposed, collisions, disabled, replaceView } = wb;
  const labelOf = (name: string) => {
    const cube = cubes(draft).find((c) => c.name === name);
    return cubeLabel({ name, title: typeof cube?.title === "string" ? cube.title : undefined });
  };
  const fieldsUnder = (root: string) =>
    (model?.paths ?? [])
      .filter((path) => path.joinPath.split(".")[0] === root)
      .reduce((sum, path) => sum + path.includes.length, 0);

  const setText = (key: "title" | "description", value: string) => {
    const { [key]: _old, ...rest } = view;
    replaceView(value ? { ...view, [key]: value } : rest);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-slot="view-settings">
        <DialogHeader>
          <DialogTitle>{t.viewSettings()}</DialogTitle>
          <DialogDescription className="figure">{String(view.name)}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {model && (
            <Field>
              <FieldLabel htmlFor="view-editor-root">{translate("host:m_e0414617313e")}</FieldLabel>
              {roots.length > 0 && (
                <div className="flex flex-wrap gap-1.5" data-slot="view-roots">
                  {roots.map((root) => (
                    <Badge
                      key={root}
                      variant="secondary"
                      className="gap-0.5 pr-0.5"
                      data-view-root={root}
                      title={labelOf(root) !== root ? `${labelOf(root)}（${root}）` : root}
                    >
                      <Table2 className="size-3" />
                      <span className="truncate">{labelOf(root)}</span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="size-4"
                        aria-label={translate("host:m_4cdd457f0507", { v0: root })}
                        disabled={disabled}
                        onClick={() =>
                          fieldsUnder(root) ? setPendingRemove(root) : wb.removeRoot(root)
                        }
                      >
                        <X />
                      </Button>
                    </Badge>
                  ))}
                </div>
              )}
              <RootSelect
                id="view-editor-root"
                draft={draft}
                value=""
                exclude={roots}
                placeholder={roots.length ? translate("host:m_63bea7d13c3c") : undefined}
                disabled={disabled}
                onChange={(next) => next && wb.addRoot(next)}
              />
              <FieldDescription>
                {roots.length > 1
                  ? translate("host:m_5d75cfb6bd0f")
                  : translate("host:m_eb00c4a2f4bd")}
              </FieldDescription>
              {roots.length > 0 && (
                <p
                  className={cn(
                    "text-xs",
                    collisions.length ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {translate("host:m_152131b96f49")} {exposed.length}{" "}
                  {translate("host:m_c799e2fd6c03")}
                  {collisions.length
                    ? translate("host:m_1baf93455ae7", { v0: collisions.length })
                    : translate("host:m_9afb9695e89b")}
                </p>
              )}
            </Field>
          )}
          <Field>
            <FieldTitle>{translate("host:m_2b018f9b1038")}</FieldTitle>
            <p className="figure text-sm">{String(view.name)}</p>
            <FieldDescription>{translate("host:m_698a0aa5e805")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="view-editor-title">{translate("host:m_4587cc06a981")}</FieldLabel>
            <Input
              id="view-editor-title"
              value={String(view.title ?? "")}
              placeholder={translate("host:m_d0780d2b2594")}
              disabled={disabled}
              onChange={(e) => setText("title", e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="view-editor-description">
              {translate("host:m_4262c45dc797")}
            </FieldLabel>
            <Textarea
              id="view-editor-description"
              rows={2}
              value={String(view.description ?? "")}
              disabled={disabled}
              onChange={(e) => setText("description", e.target.value)}
            />
          </Field>
          <Field>
            <FieldTitle>{translate("host:m_a6e42240d995")}</FieldTitle>
            <SynonymsInput
              value={synonymsOf(view)}
              label={translate("host:m_cf4180de9387", { v0: String(view.name) })}
              disabled={disabled}
              onChange={(next) => {
                const { meta } = withSynonyms(view, next);
                const { meta: _old, ...rest } = view;
                replaceView(meta ? { ...view, meta } : rest);
              }}
            />
            <FieldDescription>{translate("host:m_111633eafdaf")}</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Switch
              id="view-editor-public"
              checked={view.public !== false}
              disabled={disabled}
              onCheckedChange={(on) => {
                const { public: _old, ...rest } = view;
                replaceView(on ? rest : { ...view, public: false });
              }}
            />
            <FieldContent>
              <FieldLabel htmlFor="view-editor-public">
                {translate("host:m_e6aaca189db3")}
              </FieldLabel>
              <FieldDescription>{translate("host:m_6a4983b28f87")}</FieldDescription>
            </FieldContent>
          </Field>
        </FieldGroup>
        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={disabled}
            onClick={() => {
              onOpenChange(false);
              onRemove();
            }}
          >
            <Trash2 /> {t.removeView()}
          </Button>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            {translate("host:m_c0b3fbff51cc")}
          </Button>
        </DialogFooter>
        <AlertDialog
          open={pendingRemove !== null}
          onOpenChange={(next) => !next && setPendingRemove(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {translate("host:m_9e3c003cb8b2", { v0: labelOf(pendingRemove ?? "") })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {translate("host:m_2dbc5e1aea5f", { v0: fieldsUnder(pendingRemove ?? "") })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (pendingRemove) wb.removeRoot(pendingRemove);
                  setPendingRemove(null);
                }}
              >
                {translate("host:m_6135d4159e89")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}


export function ViewEditor({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { locale: uiLocale } = useLocale();
  const wb = useViewWorkbench();
  if (!wb)
    return (
      <p className="text-muted-foreground text-sm">
        {translate("host:m_1c5c06713870")} {translate("host:m_ba6543dc541d")}
      </p>
    );
  return (
    <section aria-label={translate("host:m_6e6d6ddbb7c1")} className="flex flex-col gap-2">
      <ViewTree onOpenSettings={onOpenSettings} />
    </section>
  );
}






function ViewTree({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { locale: uiLocale } = useLocale();
  const wb = useViewWorkbench();
  const [query, setQuery] = useState("");


  const [expanded, setExpanded] = useState<Record<string, boolean>>({});


  const [preview, setPreview] = useState<string | null>(null);
  const dragging = useRef(false);
  if (!wb) return null;
  const { draft, view, read, model, roots, tree, exposedOf, clashOf, stray, disabled } = wb;

  if (!read.ok || !model) {
    const message = read.ok ? "" : read.message;
    const convertible = !read.ok && (read.reason === "wildcard" || read.reason === "excludes");
    return (
      <div className="flex flex-col gap-3">
        <Alert>
          <AlertDescription>{message}</AlertDescription>
        </Alert>
        {convertible && (
          <div className="flex flex-col gap-1">
            <Button
              variant="outline"
              disabled={disabled}
              onClick={() => wb.replaceView(expandWildcard(draft, view))}
            >
              {translate("host:m_b7708c3e6d9d")}
            </Button>
            <p className="text-muted-foreground text-xs"> {translate("host:m_7e9537f106ff")} </p>
          </div>
        )}
      </div>
    );
  }

  if (!roots.length)
    return (
      <Field>
        <FieldLabel htmlFor="view-tree-root">{t.noRoot()}</FieldLabel>
        <RootSelect
          id="view-tree-root"
          draft={draft}
          value=""
          disabled={disabled}
          onChange={(next) => next && wb.addRoot(next)}
        />
        <FieldDescription> {translate("host:m_eb00c4a2f4bd")} </FieldDescription>
      </Field>
    );

  const byName = new Map(cubes(draft).map((cube) => [String(cube.name), cube]));
  const q = query.trim().toLowerCase();
  const matches = (m: Member) =>
    !q ||
    [m.name, m.title, m.description, m.sql].some((v) => v.toLowerCase().includes(q)) ||
    (!!m.source && synonymHit(m.source, q));
  const isOpen = (joinPath: string, isRoot: boolean) =>
    !!q ||
    (expanded[joinPath] ??
      (roots.length === 1 &&
        (isRoot || model.paths.some((p) => p.joinPath === joinPath && p.includes.length > 0))));

  const shown = (joinPath: string) => {
    const hops = joinPath.split(".");
    return hops.slice(1).every((_, i) => isOpen(hops.slice(0, i + 1).join("."), i === 0));
  };
  const anyCollapsed = tree.some(
    ({ node, depth }) => shown(node.joinPath) && !isOpen(node.joinPath, depth === 0),
  );
  const INDENT = 14;


  const onDrop = (event: React.DragEvent) => {
    const raw = event.dataTransfer.getData(MEMBER_DRAG);
    if (!raw || disabled) return;
    const drag = JSON.parse(raw) as MemberDrag;
    if (drag.from !== "columns") return;
    event.preventDefault();
    wb.setMany(drag.joinPath, roots.includes(drag.joinPath), [drag.member], false);
  };

  const row = (
    node: TreeNode,
    isRoot: boolean,
    member: Member,
    blocked: boolean,
    order: string[],
    indent: number,
  ) => {
    const key = `${node.joinPath}|${member.name}`;
    const on = wb.has(node.joinPath, member.name);
    const clash = clashOf.get(key);
    return (
      <HoverCard
        key={key}
        openDelay={300}
        closeDelay={80}
        open={preview === key}
        onOpenChange={(next) => {
          if (!next) return setPreview((current) => (current === key ? null : current));

          const here = document.querySelector(`[data-view-member="${CSS.escape(key)}"]`);
          if (!dragging.current && here?.matches(":hover")) setPreview(key);
        }}
      >
        <HoverCardTrigger asChild>
          <button
            type="button"
            data-view-member={key}
            data-in-view={on}
            data-kind={member.kind ?? "missing"}
            aria-pressed={on}
            draggable={!disabled && (on || !blocked)}
            disabled={disabled || (!on && blocked)}
            onClick={(event) =>
              wb.toggle(node.joinPath, isRoot, member.name, event.shiftKey, order)
            }
            onDragStart={(event) => {
              dragging.current = true;
              setPreview(null);
              const drag: MemberDrag = {
                joinPath: node.joinPath,
                member: member.name,
                from: "tree",
              };
              event.dataTransfer.setData(MEMBER_DRAG, JSON.stringify(drag));
              event.dataTransfer.effectAllowed = "copyMove";
            }}
            onDragEnd={() => {
              dragging.current = false;
            }}
            style={{ paddingLeft: indent }}
            className={cn(
              "flex h-6 w-full min-w-0 items-center gap-1.5 rounded-sm border-l-2 pr-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              on ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted border-transparent",
              clash && "text-destructive",
            )}
          >
            <KindIcon
              kind={member.kind}
              type={typeof member.source?.type === "string" ? member.source.type : undefined}
              dateOnly={wb.dateOnly(node.cube, member.sql)}
              className="size-3"
            />
            <span className="truncate">{displayName(member)}</span>
            {member.title && (
              <span className="text-muted-foreground figure truncate text-[11px]">
                {member.name}
              </span>
            )}
            {on && <span className="sr-only">{t.inView()}</span>}
          </button>
        </HoverCardTrigger>

        <HoverCardContent side="left" align="start" className="pointer-events-none w-80">
          <MemberPreview member={member} exposed={on ? exposedOf.get(key) : undefined} />
        </HoverCardContent>
      </HoverCard>
    );
  };

  const group = (
    node: TreeNode,
    isRoot: boolean,
    members: Member[],
    blocked: boolean,
    order: string[],
    indent: number,
  ) =>
    groupByKind(members).map((g) => (
      <div key={g.kind} className="flex flex-col" data-kind-group={g.kind}>
        <p
          className="text-muted-foreground pt-0.5 text-[10px] leading-5"
          style={{ paddingLeft: indent + 2 }}
        >
          {KIND_LABEL[g.kind]} · {g.items.length}
        </p>
        {g.items.map((m) => row(node, isRoot, m, blocked, order, indent))}
      </div>
    ));

  return (
    <div className="flex flex-col gap-2" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <div className="flex items-center gap-1">
        <Input
          size="sm"
          className="h-7 text-xs"
          aria-label={translate("host:m_07fe7522963f")}
          placeholder={translate("host:m_07fe7522963f")}
          title={t.viewTreeHint()}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 text-xs"
          disabled={!!q}
          onClick={() =>
            setExpanded(Object.fromEntries(tree.map(({ node }) => [node.joinPath, anyCollapsed])))
          }
        >
          {anyCollapsed ? t.expandAll() : t.collapseAll()}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          aria-label={t.viewSettings()}
          title={t.viewSettings()}
          onClick={onOpenSettings}
        >
          <Settings2 />
        </Button>
      </div>
      <div role="tree" aria-label={translate("host:m_6e6d6ddbb7c1")} className="flex flex-col">
        {tree.map(({ node, depth }) => {
          if (!shown(node.joinPath)) return null;
          const isRoot = depth === 0;
          const path = model.paths.find((p) => p.joinPath === node.joinPath);
          const prefix = wb.prefixOf(node.joinPath, isRoot);
          const blockedBy = wb.enteredElsewhere(node.joinPath);
          const cube = byName.get(node.cube);
          const list = membersOf(cube);
          const included = new Set(path?.includes.map((item) => item.name));
          const visible = list.filter((m) => (!m.technical || included.has(m.name)) && matches(m));
          const technical = list.filter((m) => m.technical && !included.has(m.name) && matches(m));
          const missing = (path?.includes ?? [])
            .filter((item) => !list.some((m) => m.name === item.name))
            .map((item): Member => ({
              name: item.name,
              title: "",
              description: "",
              sql: "",
              technical: false,
            }))
            .filter(matches);
          if (q && !visible.length && !technical.length && !missing.length) return null;
          const open = isOpen(node.joinPath, isRoot);
          const main = [...visible, ...missing];

          const order = groupByKind(main).flatMap((g) => g.items.map((m) => m.name));
          const technicalOrder = technical.map((m) => m.name);
          const pickable = visible.filter((m) => m.kind).map((m) => m.name);
          const allIn = pickable.length > 0 && pickable.every((name) => included.has(name));
          const count = list.filter((m) => included.has(m.name)).length;
          const label = cubeLabel({
            name: node.cube,
            title: typeof cube?.title === "string" ? cube.title : undefined,
          });

          const head = depth * INDENT;
          const indent = head + INDENT + 4;
          return (
            <div
              key={node.joinPath}
              role="treeitem"
              aria-expanded={open}
              data-view-node={node.joinPath}
              className={cn(blockedBy && !path && "opacity-70")}
            >
              <div
                className="group/table hover:bg-muted/60 flex h-7 min-w-0 items-center gap-1 rounded-sm pr-1 text-xs"
                style={{ paddingLeft: head }}
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-1 text-left disabled:cursor-default"
                  aria-label={open ? t.collapseTable(node.joinPath) : t.expandTable(node.joinPath)}
                  title={label !== node.cube ? `${label}（${node.cube}）` : node.cube}
                  disabled={!!q}
                  onClick={() => setExpanded({ ...expanded, [node.joinPath]: !open })}
                >
                  <ChevronRight
                    className={cn(
                      "text-muted-foreground size-3.5 shrink-0 transition-transform",
                      open && "rotate-90",
                    )}
                  />
                  <Table2 className="text-muted-foreground size-3.5 shrink-0" />
                  <span className="truncate font-medium">{label}</span>
                  <span className="text-muted-foreground shrink-0 text-[10px]">
                    {isRoot
                      ? translate("host:m_092e4d5a181e")
                      : (RELATIONSHIP[node.relationship ?? ""] ?? translate("host:m_e4a323cda583"))}
                  </span>
                </button>
                <span className="text-muted-foreground figure shrink-0 text-[10px]">
                  {count}/{list.length}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-5 shrink-0 px-1.5 text-[11px] opacity-0 group-hover/table:opacity-100 focus-visible:opacity-100"
                  title={t.selectTable(node.joinPath)}
                  disabled={disabled || !pickable.length || (!!blockedBy && !allIn)}
                  onClick={() => wb.setMany(node.joinPath, isRoot, pickable, !allIn)}
                >
                  {allIn ? t.clearFields() : t.addAllFields()}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="size-5 shrink-0 opacity-0 group-hover/table:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                      aria-label={t.tableActions(node.joinPath)}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuCheckboxItem
                      checked={prefix}
                      disabled={disabled}
                      onCheckedChange={(on) => wb.setPrefix(node.joinPath, isRoot, on === true)}
                    >
                      {translate("host:m_2db7e790ba27", { v0: node.joinPath })}
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => wb.onSelect({ kind: "cube", name: node.cube })}
                    >
                      {translate("host:m_0cbee1ca729f", { v0: node.cube })}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {open && blockedBy && (
                <p
                  className="text-warning-foreground py-0.5 text-[11px]"
                  style={{ paddingLeft: indent }}
                >
                  {translate("host:m_125b4318163e", { v0: blockedBy })}
                </p>
              )}
              <Reveal open={open} className="flex flex-col">
                {group(node, isRoot, main, !!blockedBy, order, indent)}
                {!list.length && !missing.length && (
                  <p
                    className="text-muted-foreground py-0.5 text-[11px]"
                    style={{ paddingLeft: indent }}
                  >
                    {translate("host:m_467cb462f64a")}
                  </p>
                )}
                {technical.length > 0 && (
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="text-muted-foreground h-6 justify-start text-[11px]"
                        style={{ paddingLeft: indent }}
                      >
                        {translate("host:m_82db250948f6")}
                        {technical.length}）
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      {technical.map((m) =>
                        row(node, isRoot, m, !!blockedBy, technicalOrder, indent),
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </Reveal>
            </div>
          );
        })}
      </div>
      {stray.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{translate("host:m_e5b2204cd721")}</p>
            {stray.map((path) => (
              <span key={path.joinPath} className="flex items-center gap-2">
                <span className="figure">{path.joinPath}</span>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={disabled}
                  onClick={() => wb.removePath(path.joinPath)}
                >
                  {translate("host:m_6135d4159e89")}
                </Button>
              </span>
            ))}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export function NewViewDialog({
  draft,
  open,
  onOpenChange,
  onCreate,
}: {
  draft: SemanticModelDraft;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (next: SemanticModelDraft, viewName: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate("host:m_4658b651af02")}</DialogTitle>
          <DialogDescription> {translate("host:m_f8df387653e6")} </DialogDescription>
        </DialogHeader>

        <NewViewForm
          draft={draft}
          onCancel={() => onOpenChange(false)}
          onCreate={(next, name) => {
            onCreate(next, name);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function NewViewForm({
  draft,
  onCancel,
  onCreate,
}: {
  draft: SemanticModelDraft;
  onCancel: () => void;
  onCreate: (next: SemanticModelDraft, viewName: string) => void;
}) {
  const { locale: uiLocale } = useLocale();


  const [roots, setRoots] = useState<string[]>(() => {
    const first = rootOptions(draft)[0]?.name;
    return first ? [first] : [];
  });
  const root = roots[0] ?? "";
  const [title, setTitle] = useState("");
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? (root ? suggestViewName(draft, root) : "");
  const error = !IDENTIFIER.test(name)
    ? translate("host:m_20cf1fcfae6c")
    : [...cubes(draft), ...objects(draft.native?.views)].some((item) => item.name === name)
      ? translate("host:m_267c908346e6")
      : "";
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!root || error) return;
        const t = title.trim();
        const view = writeView(
          { name, ...(t ? { title: t } : {}) },
          defaultMultiViewModel(draft, roots),
        );
        onCreate(withView(draft, null, view), name);
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="new-view-title">{translate("host:m_4587cc06a981")}</FieldLabel>
          <Input
            id="new-view-title"
            autoFocus
            value={title}
            placeholder={translate("host:m_d0780d2b2594")}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel>{translate("host:m_deb9ad78c30c")}</FieldLabel>
          <ul
            aria-label={translate("host:m_e0414617313e")}
            className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-md border p-1"
          >
            {rootOptions(draft).map(({ name: option, label, reach }) => {
              const checked = roots.includes(option);
              const id = `new-view-root-${option}`;


              return (
                <li
                  key={option}
                  className="hover:bg-muted/60 flex items-center gap-2 rounded-sm px-1.5 text-sm"
                >
                  <Checkbox
                    id={id}
                    checked={checked}
                    onCheckedChange={(on) =>
                      setRoots(on === true ? [...roots, option] : roots.filter((r) => r !== option))
                    }
                  />
                  <label
                    htmlFor={id}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1"
                  >
                    <Table2 className="text-muted-foreground size-3.5" />
                    <span className="truncate">{label}</span>
                    {label !== option && (
                      <span className="figure text-muted-foreground text-xs">{option}</span>
                    )}
                    <span className="text-muted-foreground ml-auto text-xs">
                      {reach
                        ? translate("host:m_12e053602cdd", { v0: reach })
                        : translate("host:m_38b364db81a2")}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <FieldDescription>
            {roots.length > 1 ? translate("host:m_5d75cfb6bd0f") : translate("host:m_ac16292cf7ad")}
          </FieldDescription>
        </Field>
        <Field data-invalid={!!name && !!error}>
          <FieldLabel htmlFor="new-view-name">{translate("host:m_2b018f9b1038")}</FieldLabel>
          <Input
            id="new-view-name"
            className="figure"
            value={name}
            aria-invalid={!!name && !!error}
            onChange={(e) => setTyped(e.target.value.trim())}
          />
          <FieldDescription>{translate("host:m_830b1cc41ef2")}</FieldDescription>
          {name && error && <p className="text-destructive text-xs">{error}</p>}
        </Field>
      </FieldGroup>
      {!root && (
        <p className="text-muted-foreground text-sm">

          {rootOptions(draft).length
            ? translate("host:m_e9dca343bd13")
            : translate("host:m_673f0b4c9d82")}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {" "}
          {translate("host:m_2cd0f3be8738")}{" "}
        </Button>
        <Button type="submit" disabled={!root || !!error}>
          {" "}
          {translate("host:m_2bfedf305a16")}{" "}
        </Button>
      </DialogFooter>
    </form>
  );
}
