"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ChevronRight, EyeOff, Lock } from "lucide-react";
import { Plus } from "@/components/icons/animated";
import { toast } from "sonner";

import { issuesAt } from "@/components/semantic-model/issues-badge";
import { KindIcon } from "@/components/semantic-model/view-kinds";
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  DatasetColumn,
  DatasetSpec,
  SemanticModelDraft,
  SemanticModelIssue,
} from "@/lib/contracts.gen";
import { t } from "@/lib/model-editor-text";
import {
  cubes,
  describeMember,
  IDENTIFIER,
  identifierFrom,
  memberColumn,
  objects,
  patchCube,
  renameMember,
  type NativeObject,
} from "@/lib/semantic-model";
import {
  addMembersToView,
  AGGREGATION_LABEL,
  convertMembers,
  memberReferences,
  newMeasure,
  type Aggregation,
  patchMembers,
  rangeSelect,
  removeMembers,
  viewFieldsUsing,
  viewTargets,
  visibleSelection,
  type MemberKind,
} from "@/lib/semantic-members";
import { cn } from "@/lib/utils";
import { synonymHit } from "@/lib/member-synonyms";
import { sortByName } from "@/lib/view-columns";

import { MeasureCreator } from "./measure-creator";
import { formats, KIND_LABEL, MemberEditor, TYPES } from "./member-editor";
import { PanelPush } from "@/components/motion";
import { RenameConfirm, renameImpact, SeverityDot, type PendingRename } from "./member-fields";

type Kind = MemberKind;

const DIMENSION_TYPE: Record<DatasetColumn["type"], string> = {
  string: "string",
  integer: "number",
  decimal: "number",
  boolean: "boolean",
  date: "time",
  timestamp: "time",
};
const NO_COLUMNS: DatasetColumn[] = [];
const columnSql = (column: string) => `{CUBE}."${column.replaceAll('"', '""')}"`;
const identOf = (column: string) =>
  IDENTIFIER.test(column) ? column : identifierFrom(column, "column");

function uniqueIn(taken: Set<string>, base: string): string {
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  taken.add(name);
  return name;
}






export function MemberTable({
  draft,
  cube,
  kind,
  dataset,
  issues,
  disabled,
  focus,
  onChange,
  onFocusMember,
}: {
  draft: SemanticModelDraft;
  cube: string;
  kind: Kind;
  dataset: DatasetSpec | undefined;
  issues: SemanticModelIssue[];
  disabled: boolean;
  focus: { member: string } | null;
  onChange: (d: SemanticModelDraft) => void;

  onFocusMember?: (member: string | null) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const owner = cubes(draft).find((c) => c.name === cube);
  const list = objects(owner?.[kind]);
  const columns = dataset?.columns ?? NO_COLUMNS;
  const tables = useMemo(() => ({ CUBE: columns.map((c) => c.column) }), [columns]);
  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);

  const [batch, setBatch] = useState(false);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(focus?.member ?? null);
  const [removing, setRemoving] = useState<string[] | null>(null);
  const [pending, setPending] = useState<PendingRename | null>(null);
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus) {
      setSelected(new Set([focus.member]));
      setAnchor(focus.member);
      setEditing(focus.member);
      setQuery("");
      if (list.some((m) => m.name === focus.member && m.public === false)) setShowHidden(true);
    }
  }
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus)
      listRef.current
        ?.querySelector(`[data-member="${CSS.escape(focus.member)}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [focus]);

  const groups = ["dimensions", "measures", "segments"] as const;
  const taken = () =>
    new Set(groups.flatMap((k) => objects(owner?.[k]).map((m) => String(m.name))));

  const validate = (index: number) => (text: string) => {
    for (const k of groups)
      for (const [i, m] of objects(owner?.[k]).entries())
        if (m.name === text && !(k === kind && i === index))
          return translate("host:m_03658a2b080e", { v0: KIND_LABEL[k], v1: text });
    return "";
  };
  const setMembers = (next: NativeObject[]) => onChange(patchCube(draft, cube, { [kind]: next }));
  const add = (members: NativeObject[]) => setMembers([...list, ...members]);

  const rename = (from: string, to: string) => {
    const next = renameMember(draft, cube, kind, from, to);
    const commit = () => {
      onChange(next);
      setEditing((e) => (e === from ? to : e));
      setSelected((s) => (s.has(from) ? new Set([...s].map((n) => (n === from ? to : n))) : s));
    };
    const lines = renameImpact(draft, next);
    if (lines.length) setPending({ lines, commit });
    else commit();
  };
  const addColumns = (cols: DatasetColumn[]) => {
    const names = taken();
    add(
      cols.map((col) => ({
        name: uniqueIn(names, identOf(col.column)),
        ...(col.label ? { title: col.label } : {}),
        ...(col.description ? { description: col.description } : {}),
        sql: columnSql(col.column),
        type: DIMENSION_TYPE[col.type] ?? "string",
        ...(dataset?.primary_key?.includes(col.column) ? { primary_key: true } : {}),
      })),
    );
  };
  const addBlank = () => {
    const name = uniqueIn(taken(), kind === "dimensions" ? "dimension" : "measure");
    add([{ name, type: kind === "dimensions" ? "string" : "sum", sql: "" }]);
    setEditing(name);
    setQuery("");
  };

  const skippedNote = (skipped: string[]) => {
    if (skipped.length) toast.info(t.skippedKeys(skipped.length));
  };
  const patchSelected = (names: string[], patch: NativeObject) => {
    const result = patchMembers(draft, cube, kind, names, patch);
    onChange(result.draft);
    skippedNote(result.skipped);
  };
  const remove = (names: string[]) => {
    const result = removeMembers(draft, cube, kind, names);
    onChange(result.draft);
    skippedNote(result.skipped);
    setSelected(new Set());
  };
  const addToView = (view: string, names: string[]) => {
    onChange(addMembersToView(draft, view, cube, names));
    toast.success(t.addedToView(view));
  };

  const replaceMember = (next: NativeObject) => {
    if (!editing) return;
    const to = String(next.name);
    const swap = (base: SemanticModelDraft) => {
      const current = cubes(base).find((c) => c.name === cube);
      return patchCube(base, cube, {
        [kind]: objects(current?.[kind]).map((m) => (m.name === to ? next : m)),
      });
    };
    if (to === editing) return onChange(swap(draft));
    const result = swap(renameMember(draft, cube, kind, editing, to));
    const commit = () => {
      onChange(result);
      setEditing(to);
    };
    const lines = renameImpact(draft, result);
    if (lines.length) setPending({ lines, commit });
    else commit();
  };

  const measureFrom = (member: NativeObject, type: Aggregation) => {
    const name = String(member.name);
    const comment = columnComment(member);
    const measure: NativeObject = {
      ...newMeasure({
        type,
        column: name,
        label: (typeof member.title === "string" && member.title) || comment,
        taken: taken(),
      }),
      sql: String(member.sql ?? ""),
    };
    onChange(patchCube(draft, cube, { measures: [...objects(owner?.measures), measure] }));
    toast.success(t.addedMeasure(String(measure.name)));
  };

  const convert = (names: string[]) => {
    const { draft: next, skipped } = convertMembers(draft, cube, kind, names);
    if (next !== draft) onChange(next);
    if (skipped.length) toast.info(t.notConverted(skipped.join("、")));
    setSelected(new Set());
  };
  const copyName = (name: string) =>
    void navigator.clipboard.writeText(name).then(
      () => toast.success(t.nameCopied()),
      () => toast.error(t.copyNameFailed()),
    );

  const used = new Set(list.map((m) => memberColumn(m.sql)));
  const unused =
    kind === "dimensions"
      ? sortByName(
          columns
            .filter((c) => !used.has(c.column))
            .map((c) => ({ ...c, name: c.column, title: c.label || undefined })),
        )
      : [];

  const q = query.trim().toLowerCase();

  const rows = sortByName(
    list.map((member, index) => ({
      member,
      index,
      name: String(member.name ?? ""),
      title: typeof member.title === "string" ? member.title : undefined,
    })),
  ).filter(
    ({ member }) =>
      !q ||
      [member.name, member.title, member.description, describeMember(member, kind)].some((v) =>
        String(v ?? "")
          .toLowerCase()
          .includes(q),
      ) ||
      synonymHit(member, q),
  );


  const shown = rows.filter(({ member }) => member.public !== false);
  const hidden = rows.filter(({ member }) => member.public === false);

  const hiddenOpen = showHidden || !!q || hidden.some(({ name }) => name === editing);
  const visible = [...shown, ...(hiddenOpen ? hidden : [])];
  const visibleNames = visible.map(({ name }) => name);

  const chosen = visibleNames.filter((name) => selected.has(name));
  const isKey = (name: string) => list.some((m) => m.name === name && m.primary_key === true);
  const allVisible = visibleNames.length > 0 && visibleNames.every((name) => selected.has(name));
  const someVisible = visibleNames.some((name) => selected.has(name));
  const typeLabel = (type: unknown) =>
    TYPES[kind].find(([value]) => value === type)?.[1] ?? String(type ?? "");

  const columnComment = (member: NativeObject) =>
    columns.find((c) => c.column === memberColumn(member.sql))?.description ?? "";
  const commentOf = (member: NativeObject) =>
    (typeof member.description === "string" && member.description) || columnComment(member);
  const editingMember = list.find((m) => m.name === editing);
  const editingIndex = list.findIndex((m) => m.name === editing);

  const removingKeys = (removing ?? []).filter(isKey);
  const deletable = (removing ?? []).filter((name) => !isKey(name));
  const removingFields = deletable.length ? viewFieldsUsing(draft, cube, deletable) : [];


  const open = (name: string) => {
    setEditing(name);
    onFocusMember?.(name);
  };
  const exitBatch = () => {
    setBatch(false);
    setSelected(new Set());
    setAnchor(null);
  };
  function click(event: MouseEvent, name: string) {
    if (!batch) return open(name);
    if (event.shiftKey) {
      setSelected(rangeSelect(visibleNames, anchor, name, selected));
      return;
    }
    const next = new Set(selected);
    if (!next.delete(name)) next.add(name);
    setSelected(next);
    setAnchor(name);
  }

  const targetsOf = (name: string) => (batch && selected.has(name) ? chosen : [name]);

  if (creating && kind === "measures")
    return (
      <PanelPush depth={1} id="create">
        <MeasureCreator
          columns={columns}
          taken={taken()}
          disabled={disabled}
          onCancel={() => setCreating(false)}
          onCreate={(measure) => {
            add([measure]);
            setCreating(false);
            open(String(measure.name));
          }}
        />
      </PanelPush>
    );
  if (editingMember)
    return (
      <PanelPush depth={1} id={`edit:${editing}`}>
        <MemberEditor

          key={editing ?? ""}
          kind={kind}
          member={editingMember}
          columnComment={columnComment(editingMember)}
          references={memberReferences(
            columns,
            (["dimensions", "measures"] as const).flatMap((group) =>
              objects(owner?.[group]).map((m) => ({
                name: String(m.name),
                title: typeof m.title === "string" ? m.title : undefined,
                kind: group,
              })),
            ),
            String(editingMember.name),
          )}
          issues={issuesAt(issues, ["cubes", cube, kind, editing ?? ""])}
          disabled={disabled}
          keyless={!!dataset && !dataset.primary_key?.length}
          tables={tables}
          validate={validate(editingIndex)}
          onRename={(to) => editing && rename(editing, to)}
          onPatch={(patch) =>
            setMembers(list.map((m, i) => (i === editingIndex ? { ...m, ...patch } : m)))
          }
          onReplace={replaceMember}
          onBack={() => {
            setEditing(null);
            onFocusMember?.(null);
          }}
        />
        <RenameConfirm pending={pending} onClose={() => setPending(null)} />
      </PanelPush>
    );

  return (
    <PanelPush depth={0} id="list">
      <div ref={listRef} className="flex flex-col gap-2">
        {list.length > 10 ? (
          <Input
            size="sm"
            className="h-7"
            aria-label={translate("host:m_df408aa21fe0", { v0: KIND_LABEL[kind] })}
            placeholder={translate("host:m_07fe7522963f")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        ) : null}

        {!batch || !chosen.length ? (
          <div className="text-muted-foreground flex min-h-7 items-center gap-2 px-2 text-[11px]">
            <span className="min-w-0 flex-1">{batch ? t.batchHint() : t.browseHint()}</span>
            {batch ? (
              <Button variant="outline" size="xs" onClick={exitBatch}>
                {t.done()}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="xs"
                disabled={!list.length}
                onClick={() => {
                  setBatch(true);
                  onFocusMember?.(null);
                }}
              >
                {t.batch()}
              </Button>
            )}
          </div>
        ) : (
          <div
            role="toolbar"
            aria-label={t.selected(chosen.length)}
            className="bg-muted/60 flex min-h-7 flex-wrap items-center gap-1 rounded-md px-2 py-0.5 text-xs"
          >
            <span className="mr-1 font-medium">{t.selected(chosen.length)}</span>
            <Button
              variant="ghost"
              size="xs"
              disabled={disabled}
              onClick={() => patchSelected(chosen, { public: undefined })}
            >
              {translate("host:m_7a73baf0ce9a")}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={disabled}
              onClick={() => patchSelected(chosen, { public: false })}
            >
              {t.hide()}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs" disabled={disabled}>
                  {t.changeType()}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">

                {TYPES[kind]
                  .filter(([value]) => value !== "number" || kind === "dimensions")
                  .map(([value, text]) => (
                    <DropdownMenuItem
                      key={value}
                      onSelect={() => patchSelected(chosen, { type: value })}
                    >
                      {text}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {kind === "measures" ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="xs" disabled={disabled}>
                    {t.changeFormat()}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {formats().map(([value, text]) => (
                    <DropdownMenuItem
                      key={value}
                      onSelect={() =>
                        patchSelected(chosen, { format: value === "none" ? undefined : value })
                      }
                    >
                      {text}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Button
              variant="ghost"
              size="xs"
              disabled={disabled || chosen.every(isKey)}
              onClick={() => convert(chosen)}
            >
              {kind === "dimensions" ? t.toMeasure() : t.toDimension()}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs" disabled={disabled}>
                  {t.addToView()}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-w-72">
                {viewTargets(draft, cube).map((target) => (
                  <DropdownMenuItem
                    key={target.view}
                    disabled={!!target.reason}
                    title={target.reason === "no_path" ? t.noPath() : target.message}
                    onSelect={() => addToView(target.view, chosen)}
                  >
                    <span className="truncate">{target.title}</span>
                    {target.title !== target.view ? (
                      <span className="text-muted-foreground font-mono text-xs">{target.view}</span>
                    ) : null}
                    {target.reason ? (
                      <span className="text-muted-foreground ml-auto truncate text-[11px]">
                        {target.reason === "no_path" ? t.noPath() : target.message}
                      </span>
                    ) : null}
                  </DropdownMenuItem>
                ))}
                {!objects(draft.native?.views).length ? (
                  <DropdownMenuItem disabled>{t.noViews()}</DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="xs"
              className="text-destructive"
              disabled={disabled || chosen.every(isKey)}
              onClick={() => setRemoving(chosen)}
            >
              {translate("host:m_2f9daa828907")}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto"
              onClick={() => setSelected(new Set())}
            >
              {translate("host:m_74966e20df2e")}
            </Button>
            <Button variant="outline" size="xs" onClick={exitBatch}>
              {t.done()}
            </Button>
          </div>
        )}
        <Table className="table-fixed text-xs" containerClassName="overflow-x-visible">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {batch ? (
                <TableHead className="h-7 w-7 px-1">
                  <Checkbox
                    aria-label={t.selectVisible()}
                    checked={allVisible ? true : someVisible ? "indeterminate" : false}
                    disabled={!visibleNames.length}
                    onCheckedChange={() => setSelected(visibleSelection(visibleNames, selected))}
                  />
                </TableHead>
              ) : null}
              <TableHead className="h-7 px-1">{translate("host:m_d44e9b3d3b31")}</TableHead>
              <TableHead className="h-7 w-16 px-1">
                {kind === "measures"
                  ? translate("host:m_a4768faecb38")
                  : translate("host:m_ba40014ff496")}
              </TableHead>
              <TableHead className="h-7 w-6 px-0.5">
                <span className="sr-only">{translate("host:m_7a73baf0ce9a")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map(({ member, index, name }, i) => {
              const title = typeof member.title === "string" ? member.title : "";
              const isSelected = batch && selected.has(name);
              const targets = targetsOf(name);
              const onlyKeys = list
                .filter((m) => targets.includes(String(m.name)))
                .every((m) => m.primary_key === true);
              return (
                <Fragment key={`${name}~${index}`}>
                  {hidden.length > 0 && i === shown.length ? (
                    <HiddenToggle
                      kind={kind}
                      count={hidden.length}
                      open={hiddenOpen}
                      locked={!!q}
                      columns={batch ? 4 : 3}
                      onToggle={() => setShowHidden((v) => !v)}
                    />
                  ) : null}
                  <ContextMenu
                    onOpenChange={(open) => {
                      if (open && batch && !isSelected) {
                        setSelected(new Set([name]));
                        setAnchor(name);
                      }
                    }}
                  >
                    <ContextMenuTrigger asChild>
                      <TableRow
                        data-member={name}
                        data-state={isSelected ? "selected" : undefined}
                        className={cn("select-none", batch ? "cursor-default" : "cursor-pointer")}

                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key === "Enter" || event.key === "F2") {
                            event.preventDefault();
                            open(name);
                          }
                        }}
                        onClick={(event) => click(event, name)}
                      >
                        {batch ? (
                          <TableCell className="px-1 py-1" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              aria-label={t.selectRow(name)}
                              checked={isSelected}
                              onCheckedChange={() => {
                                const next = new Set(selected);
                                if (!next.delete(name)) next.add(name);
                                setSelected(next);
                                setAnchor(name);
                              }}
                            />
                          </TableCell>
                        ) : null}
                        <TableCell className="px-1 py-1 whitespace-normal">

                          <div className="flex min-w-0 items-center gap-1">

                            <KindIcon
                              kind={kind === "measures" ? "measure" : "dimension"}
                              type={typeof member.type === "string" ? member.type : undefined}
                              dateOnly={
                                columns.find((c) => c.column === memberColumn(member.sql))?.type ===
                                "date"
                              }
                              className="size-3"
                            />
                            <SeverityDot issues={issuesAt(issues, ["cubes", cube, kind, name])} />
                            {title ? <span className="truncate font-medium">{title}</span> : null}
                            <span
                              className={cn(
                                "truncate font-mono",
                                title && "text-muted-foreground text-[11px]",
                              )}
                            >
                              {name}
                            </span>
                          </div>
                          <p
                            className="text-muted-foreground line-clamp-2 text-[11px] break-all"
                            title={[describeMember(member, kind), commentOf(member)]
                              .filter(Boolean)
                              .join("\n")}
                          >
                            {describeMember(member, kind)}
                            {commentOf(member) ? (
                              <span className="text-foreground/70"> · {commentOf(member)}</span>
                            ) : null}
                          </p>
                        </TableCell>
                        <TableCell className="text-muted-foreground px-1 py-1 whitespace-normal">
                          {typeLabel(member.type)}
                        </TableCell>
                        <TableCell className="text-muted-foreground px-0.5 py-1">
                          {member.primary_key === true ? (
                            <Lock
                              aria-label={translate("host:m_2383fee268ae")}
                              className="size-3"
                            />
                          ) : member.public === false ? (
                            <EyeOff aria-label={t.hiddenMark()} className="size-3" />
                          ) : null}
                        </TableCell>
                      </TableRow>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="w-44">
                      <ContextMenuItem onSelect={() => open(name)}>
                        {translate("host:m_051836569928")}
                      </ContextMenuItem>
                      <ContextMenuItem onSelect={() => copyName(name)}>
                        {t.copyName()}
                      </ContextMenuItem>
                      {kind === "dimensions" && !batch ? (
                        <>
                          <ContextMenuSeparator />
                          {(member.type === "number"
                            ? (["sum", "count", "count_distinct"] as const)
                            : (["count", "count_distinct"] as const)
                          ).map((type) => (
                            <ContextMenuItem
                              key={type}
                              disabled={disabled}
                              onSelect={() => measureFrom(member, type)}
                            >
                              {t.measureFrom(AGGREGATION_LABEL[type]())}
                            </ContextMenuItem>
                          ))}
                        </>
                      ) : null}
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        disabled={disabled || onlyKeys}
                        onSelect={() => convert(targets)}
                      >
                        {kind === "dimensions" ? t.toMeasure() : t.toDimension()}
                      </ContextMenuItem>
                      <ContextMenuItem
                        disabled={disabled}
                        onSelect={() =>
                          patchSelected(targets, {
                            public: member.public === false ? undefined : false,
                          })
                        }
                      >
                        {member.public === false ? translate("host:m_7a73baf0ce9a") : t.hide()}
                      </ContextMenuItem>
                      <ContextMenuItem
                        variant="destructive"
                        disabled={disabled || onlyKeys}
                        onSelect={() => setRemoving(targets)}
                      >
                        {translate("host:m_2f9daa828907")}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                </Fragment>
              );
            })}
            {hidden.length > 0 && !hiddenOpen ? (
              <HiddenToggle
                kind={kind}
                count={hidden.length}
                open={false}
                locked={false}
                columns={batch ? 4 : 3}
                onToggle={() => setShowHidden(true)}
              />
            ) : null}
            {!rows.length ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={batch ? 4 : 3}
                  className="text-muted-foreground py-3 text-center"
                >
                  {q
                    ? translate("host:m_7d0b25ccdcee")
                    : translate("host:m_e62cd52d1472", { v0: KIND_LABEL[kind] })}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <Button
          variant="ghost"
          size="xs"
          className="self-start"
          disabled={disabled}
          onClick={() => (kind === "measures" ? setCreating(true) : addBlank())}
        >
          <Plus /> {translate("host:m_7a8a11ead507")}
          {KIND_LABEL[kind]}
        </Button>
        {unused.length ? (
          <Collapsible className="rounded-md border">
            <div className="flex items-center px-1 py-0.5">
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="xs" className="group">
                  <ChevronRight className="transition-transform group-data-[state=open]:rotate-90" />{" "}
                  {translate("host:m_e4585ebdc03b")}
                  {unused.length})
                </Button>
              </CollapsibleTrigger>
              <Button
                variant="link"
                size="xs"
                className="ml-auto"
                disabled={disabled}
                onClick={() => addColumns(unused)}
              >
                {" "}
                {translate("host:m_2aa90361ab8e")}{" "}
              </Button>
            </div>
            <CollapsibleContent>
              <ul className="border-t px-2 py-1 text-xs">
                {unused.map((col) => (
                  <li key={col.column} className="flex items-center gap-2 py-0.5">
                    <span className="truncate font-mono">{col.column}</span>
                    <span className="text-muted-foreground truncate">{col.label}</span>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="ml-auto"
                      disabled={disabled}
                      onClick={() => addColumns([col])}
                    >
                      {" "}
                      {translate("host:m_2a7d0511e767")}{" "}
                    </Button>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
        <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t.removeTitle(deletable.length, KIND_LABEL[kind])}
              </AlertDialogTitle>
            </AlertDialogHeader>
            <ul className="bg-muted max-h-32 overflow-auto rounded-md p-2 font-mono text-xs">
              {deletable.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            {removingKeys.length ? (
              <p className="text-muted-foreground text-xs">{t.skippedKeys(removingKeys.length)}</p>
            ) : null}
            <AlertDialogDescription>
              {removingFields.length ? t.removeFields() : t.removeNoFields()}
            </AlertDialogDescription>
            {removingFields.length ? (
              <ul className="bg-muted max-h-32 overflow-auto rounded-md p-2 font-mono text-xs">
                {removingFields.map((field) => (
                  <li key={field}>{field}</li>
                ))}
              </ul>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel>{translate("host:m_2cd0f3be8738")}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={!deletable.length}
                onClick={() => {
                  remove(deletable);
                  setRemoving(null);
                }}
              >
                {translate("host:m_2f9daa828907")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PanelPush>
  );
}


function HiddenToggle({
  kind,
  count,
  open,
  locked,
  columns,
  onToggle,
}: {
  kind: Kind;
  count: number;
  open: boolean;
  locked: boolean;
  columns: number;
  onToggle: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={columns} className="px-1 py-1 whitespace-normal">
        <Button
          variant="ghost"
          size="xs"
          className="group text-muted-foreground w-full justify-start"
          aria-expanded={open}
          disabled={locked}
          onClick={onToggle}
        >
          <ChevronRight className={cn("transition-transform", open && "rotate-90")} />{" "}
          {translate("host:m_ac818f34c714")}
          {KIND_LABEL[kind]}（{count}）
          <span className="truncate font-normal">
            {" "}
            {translate("host:m_b963cbe99135")}
            {KIND_LABEL[kind]}
            {translate("host:m_95f5e43efe1a")}{" "}
          </span>
        </Button>
      </TableCell>
    </TableRow>
  );
}
