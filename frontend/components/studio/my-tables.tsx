"use client";












import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Ellipsis, Loader2, Table2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { batchCodes } from "@/lib/new-code";
import { SpaceOption } from "@/components/assistant/convert-table";
import { CodeValue } from "@/components/code-value";
import { HelpTip } from "@/components/help-tip";
import { useSpace } from "@/components/space-provider";
import { ResourceAccessDialog } from "@/components/spaces/resource-access";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { ApplyCancelled } from "@/lib/apply-flow";
import { pinContext } from "@/lib/assistant/context-registry";
import { t } from "@/lib/assistant/text";
import { stashSaveMode } from "@/lib/code-apply";
import { useApplyStateIn } from "@/lib/code-change";
import { confirmDialog } from "@/lib/confirm";
import type { DatasetSpec, MyTable } from "@/lib/contracts.gen";
import { useDatasets, useWhoAmI } from "@/lib/hooks";
import {
  MY_TABLES_KEY,
  copyDeps,
  copyKey,
  copyPlan,
  copyTargets,
  deleteMyTable,
  groupMyTables,
  isStale,
  listMyTables,
  myTableActions,
  nameTaken,
  retryImport,
} from "@/lib/my-tables";
import {
  loadRecordAt,
  nameKey,
  saveRecordAt,
  type ConvertRecord,
  type ConvertStage,
  type ConvertTable,
} from "@/lib/sheet-convert";
import { runTable, type TableTask } from "@/lib/sheet-convert-run";
import { st } from "@/lib/studio/text";
import { cn } from "@/lib/utils";




const running = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const useCopyVersion = () =>
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );

const STAGE_LABEL: Record<ConvertStage, () => string> = {
  created_pending: t.stageWaiting,
  requested: t.stageRequested,
  applying: t.stageApplying,
  importing: t.stageImporting,
  done: t.statusCompleted,
  failed: t.stageFailed,
};


async function drive(options: {
  sourceId: string;
  spaceId: string;
  spaceName: string;
  review: boolean;
  task: TableTask;
  onDone: () => void;
}) {
  const { sourceId, spaceId, spaceName, review, task } = options;
  const key = copyKey(sourceId);
  running.add(sourceId);

  const row: TableTask = { ...task };
  delete row.columns;
  let current: ConvertRecord = { spaceId, tables: [row] };
  const save = (record: ConvertRecord) => {
    current = record;
    saveRecordAt(key, record);
    emit();
  };
  save(current);
  try {
    const result = await runTable(task, copyDeps({ sourceId, spaceId, review }), (stage, patch) =>
      save({ ...current, tables: [{ ...current.tables[0]!, ...patch, stage }] }),
    );
    if (result.stage === "done") toast.success(st.copyDone(spaceName));
    else if (result.stage === "failed")
      toast.error(st.copyFailed(result.error || result.failure || ""));
  } finally {
    running.delete(sourceId);
    emit();
    options.onDone();
  }
}



export function useMyTables() {
  return useQuery({ queryKey: MY_TABLES_KEY, queryFn: ({ signal }) => listMyTables(signal) });
}


async function removeTable(table: MyTable, refresh: () => void) {
  const ok = await confirmDialog({
    title: st.deleteTableTitle(table.name),
    description: st.deleteTableDescription(),
    confirmLabel: st.deleteTable(),
    destructive: true,
  });
  if (!ok) return;
  try {
    const outcome = await deleteMyTable(table);
    if (outcome === "draft_only") toast.error(st.deleteTableDraftOnly());
    else if (outcome === "requested") toast.success(st.deleteTableRequested(table.name));
    else toast.success(st.deleteTableStarted(table.name));
  } catch (error) {
    if (error instanceof ApplyCancelled) return;
    toast.error(st.deleteTableFailed(error instanceof Error ? error.message : String(error)));
  } finally {
    refresh();
  }
}

export function MyTablesSection({
  query,
  activeKey,
  onOpen,
}: {
  query: string;

  activeKey?: string;

  onOpen?: (id: string, label: string) => void;
}) {
  const { locale } = useLocale();
  const list = useMyTables();
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["datasets"] });
  const { spaces } = useSpace();
  const [open, setOpen] = useState(true);
  const [copying, setCopying] = useState<MyTable | null>(null);
  const [access, setAccess] = useState<MyTable | null>(null);
  const groups = groupMyTables(list.data ?? [], query);
  if (list.isPending || list.isError) return null;

  if (query.trim() && groups.length === 0) return null;
  const count = groups.reduce((n, g) => n + g.tables.length, 0);
  const accessSpace = access ? spaces.find((s) => s.id === access.space_id) : undefined;
  const uploaded = (at: string | null | undefined) =>
    at ? new Date(at).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }) : null;
  return (
    <section className="mb-2" data-group="my-tables">
      <div className="flex items-center gap-1 pr-2">
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5 text-xs font-medium"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{st.myTables()}</span>
          {count ? (
            <span className="text-foreground/60 shrink-0 tabular-nums">· {count}</span>
          ) : null}
        </button>
        <HelpTip side="right">{st.myTablesHelp()}</HelpTip>
      </div>
      {open ? (
        count === 0 ? (
          <p className="text-muted-foreground px-2 py-1 pl-6 text-xs">{st.myTablesEmpty()}</p>
        ) : (
          groups.map((group) => (
            <div key={group.spaceId ?? ""} className="mt-0.5">
              <p className="text-muted-foreground/80 truncate px-2 pt-1 pb-0.5 pl-6 text-[11px]">
                {group.spaceName ?? st.platformShared()}
              </p>
              <ul>
                {group.tables.map((table) => {
                  const actions = myTableActions(table);
                  const at = uploaded(table.uploaded_at);
                  const used = uploaded(table.last_used_at);
                  const stale = isStale(table);
                  const href = `/admin/datasets/edit?id=${encodeURIComponent(table.id)}`;
                  const open = onOpen ? () => onOpen(table.id, table.name) : undefined;
                  const rowClass = cn(
                    "hover:bg-muted flex w-full items-start gap-1.5 rounded-md px-2 py-1.5 pr-8 text-left text-sm",
                    activeKey === `table:${table.id}` && "bg-muted font-medium",
                  );
                  const body = (
                    <>
                      <Table2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate">{table.name}</span>
                          {stale ? (
                            <Badge
                              variant="outline"
                              className="text-muted-foreground shrink-0 px-1 py-0 text-[10px] font-normal"
                              title={st.tableStaleHelp()}
                              data-slot="my-table-stale"
                            >
                              {st.tableStale()}
                            </Badge>
                          ) : null}
                        </span>
                        <span className="text-muted-foreground block truncate text-[11px]">
                          {table.rows == null ? st.tableNoData() : st.tableRows(table.rows)}
                          {used
                            ? ` · ${st.lastUsedAt(used)}`
                            : at
                              ? ` · ${st.uploadedAt(at)}`
                              : null}
                        </span>
                      </span>
                    </>
                  );
                  return (
                    <li key={table.id} className="group/leaf relative" data-table={table.id}>
                      {open ? (
                        <button
                          type="button"
                          className={rowClass}
                          style={{ paddingLeft: 28 }}
                          title={table.name}
                          onClick={open}
                        >
                          {body}
                        </button>
                      ) : (
                        <Link
                          href={href}
                          className={rowClass}
                          style={{ paddingLeft: 28 }}
                          title={table.name}
                        >
                          {body}
                        </Link>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 absolute top-1.5 right-1.5 rounded p-1 opacity-0 outline-none group-hover/leaf:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 data-[state=open]:opacity-100"
                            aria-label={`${st.tableActions()} · ${table.name}`}
                            title={st.tableActions()}
                            data-action="my-table-menu"
                          >
                            <Ellipsis className="size-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {open ? (
                            <DropdownMenuItem onSelect={open}>{t.convertOpen()}</DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem asChild>
                              <Link href={href}>{t.convertOpen()}</Link>
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            onSelect={() => {
                              pinContext({ kind: "table", id: table.id, label: table.name });
                              toast.success(st.tableAddedToChat(table.name));
                            }}
                          >
                            {st.addTableToChat()}
                          </DropdownMenuItem>
                          {actions.copy ? (
                            <DropdownMenuItem
                              data-action="my-table-copy"
                              onSelect={() => setCopying(table)}
                            >
                              {st.copyToTeam()}
                            </DropdownMenuItem>
                          ) : null}
                          {actions.access && spaces.some((s) => s.id === table.space_id) ? (
                            <DropdownMenuItem onSelect={() => setAccess(table)}>
                              {st.tableAccess()}
                            </DropdownMenuItem>
                          ) : null}
                          <DropdownMenuItem
                            variant="destructive"
                            data-action="my-table-delete"
                            onSelect={() => void removeTable(table, refresh)}
                          >
                            {st.deleteTable()}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )
      ) : null}
      {copying ? <CopyTableDialog source={copying} onClose={() => setCopying(null)} /> : null}
      {access && accessSpace ? (
        <ResourceAccessDialog
          space={accessSpace}
          resource={{ kind: "table", id: access.id, name: access.name }}
          onClose={() => setAccess(null)}
          onRestoreFocus={() => undefined}
        />
      ) : null}
    </section>
  );
}



function CopyTableDialog({ source, onClose }: { source: MyTable; onClose: () => void }) {
  useLocale();
  useCopyVersion();
  const queryClient = useQueryClient();
  const who = useWhoAmI();
  const admin = who.data?.role === "admin";
  const { spaces } = useSpace();
  const targets = useMemo(() => copyTargets(spaces, admin), [spaces, admin]);

  const record = loadRecordAt(copyKey(source.id));
  const row: ConvertTable | undefined = record?.tables[0];
  const busy = running.has(source.id);

  const pending = !!row && row.stage !== "done" && row.stage !== "failed";

  const retry = retryImport(row);
  const locked = pending || !!retry;

  const [picked, setPicked] = useState<string | null>(null);
  const space = locked
    ? targets.find((s) => s.id === record!.spaceId)
    : (targets.find((s) => s.id === picked) ?? targets[0]);
  const apply = useApplyStateIn(space?.id);
  const draftOnly = apply.loaded && stashSaveMode(apply.state, "table", "") === "draft";

  const spec = useQuery({
    queryKey: ["datasets", "spec", source.id],
    queryFn: ({ signal }) =>
      api.get<DatasetSpec>(`/datasets/${encodeURIComponent(source.id)}`, signal),
  });

  const uploaded = useDatasets({ uploadedOnly: true, allSpaces: true });
  const [name, setName] = useState<string | null>(null);
  const taken = useMemo(
    () =>
      new Set(
        (uploaded.data ?? []).filter((d) => d.space_id === space?.id).map((d) => nameKey(d.name)),
      ),
    [uploaded.data, space?.id],
  );
  const plan = useMemo(
    () => (spec.data && space ? copyPlan(spec.data, taken, name ?? undefined) : null),
    [spec.data, space, taken, name],
  );
  const conflict = !!plan && name !== null && nameTaken(plan.name, taken);
  const listError = uploaded.error;
  const [starting, setStarting] = useState(false);

  const finish = () => void queryClient.invalidateQueries({ queryKey: ["datasets"] });
  const start = (task: TableTask) => {
    if (!space) return;
    void drive({
      sourceId: source.id,
      spaceId: space.id,
      spaceName: space.name,
      review: apply.state.review,
      task,
      onDone: finish,
    });
  };
  const copy = async () => {
    if (!plan || !space) return;
    setStarting(true);
    try {
      const [code] = await batchCodes("table", [plan.name], space.id);
      start({
        sheet: "",
        code: code!,
        name: plan.name.trim(),
        mode: "new",
        stage: "created_pending",
        columns: plan.columns,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  };
  const canStart =
    !!space &&
    !!plan &&
    apply.loaded &&
    !draftOnly &&
    !busy &&
    !pending &&
    !starting &&
    uploaded.isSuccess &&
    !conflict &&
    plan.name.trim().length > 0 &&
    plan.columns.length > 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-slot="copy-table-dialog">
        <DialogHeader>
          <DialogTitle>{st.copyToTeam()}</DialogTitle>
          <DialogDescription>{st.copyDescription(source.name)}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-1.5">
          <Label>{st.copySpace()}</Label>
          {targets.length ? (
            <Select value={space?.id ?? ""} onValueChange={setPicked} disabled={locked || busy}>
              <SelectTrigger className="w-full" data-slot="copy-space">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {targets.map((s) => (
                  <SpaceOption key={s.id} space={s} />
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-muted-foreground text-xs">{st.copyNoSpace()}</p>
          )}
          {draftOnly ? (
            <p className="text-destructive text-xs">{t.convertSpaceDraft()}</p>
          ) : apply.loaded && apply.state.review && !row ? (
            <p className="text-muted-foreground text-xs">{st.copyReview()}</p>
          ) : null}
        </div>

        {row && (pending || busy || row.stage !== "done") ? (
          <div className="grid gap-1 rounded-md border p-2" data-slot="copy-progress">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
              <Badge
                variant={row.stage === "failed" ? "destructive" : "secondary"}
                className="shrink-0"
              >
                {busy && row.stage !== "done" && row.stage !== "failed" ? (
                  <Loader2 className="animate-spin" />
                ) : null}
                {STAGE_LABEL[row.stage]()}
              </Badge>
            </div>
            <p className="text-muted-foreground figure truncate text-[11px]">{row.code}</p>
            {row.stage === "requested" && !busy ? (
              <p className="text-muted-foreground text-xs">{st.copyRequested()}</p>
            ) : null}
            {row.stage === "failed" ? (
              <p className="text-destructive text-xs break-words">
                {st.copyFailed(row.error || row.failure || "")}
              </p>
            ) : null}
          </div>
        ) : null}

        {!locked && !busy ? (
          spec.isError ? (
            <p className="text-destructive text-xs">
              {st.copyLoadFailed(spec.error instanceof Error ? spec.error.message : "")}
            </p>
          ) : listError ? (
            <p className="text-destructive text-xs">
              {t.convertListFailed(listError instanceof Error ? listError.message : "")}
            </p>
          ) : plan ? (
            <div className="grid gap-1.5">
              <Label htmlFor="copy-table-name">{st.copyName()}</Label>
              <Input
                id="copy-table-name"
                value={name ?? plan.name}
                maxLength={200}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={conflict || undefined}
              />
              {conflict ? (
                <p className="text-destructive text-xs">{st.copyNameTaken()}</p>
              ) : (
                <div className="grid gap-1.5">
                  <Label>{translate("host:m_e66883ffd17e")}</Label>
                  <CodeValue code="" />
                  <p className="text-muted-foreground text-[11px]">
                    {translate("host:m_46ad45dd9bd9")}
                  </p>
                </div>
              )}
            </div>
          ) : space ? (
            <p className="text-muted-foreground flex items-center gap-2 text-xs">
              <Loader2 className="size-3.5 animate-spin" />
            </p>
          ) : null
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {translate("common:cancel")}
          </Button>
          {pending ? (
            <Button
              disabled={busy || !space || !apply.loaded}
              onClick={() => start({ ...row! })}
              data-slot="copy-continue"
            >
              {t.convertContinue()}
            </Button>
          ) : retry ? (
            <Button
              disabled={busy || !space || !apply.loaded}
              onClick={() => start(retry)}
              data-slot="copy-reimport"
            >
              {t.convertReimport()}
            </Button>
          ) : (
            <Button disabled={!canStart} data-slot="copy-confirm" onClick={() => void copy()}>
              {st.copyConfirm()}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
