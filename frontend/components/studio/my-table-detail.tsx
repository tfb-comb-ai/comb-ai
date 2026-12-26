"use client";









import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { VersionTableSample } from "@/components/datasets/version-table-sample";
import { HelpTip } from "@/components/help-tip";
import {
  Card,
  DetailShell,
  FieldSearch,
  FieldTable,
  InfoGrid,
  Missing,
  matches,
} from "@/components/studio/asset-views";
import { useMyTables } from "@/components/studio/my-tables";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useSpaceCard } from "@/components/space-provider";
import { UserRef } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { ApplyCancelled } from "@/lib/apply-flow";
import { codeOfInstance } from "@/lib/assistant/context-label";
import { t } from "@/lib/assistant/text";
import type { DatasetSpec, TableProfile } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { useVersions } from "@/lib/hooks";
import { notesOf, saveTableNotes, type TableNotes } from "@/lib/my-tables";
import { st } from "@/lib/studio/text";
import { cn } from "@/lib/utils";

type Section = "details" | "preview" | "features";

const TYPE_LABEL: Record<string, () => string> = {
  string: t.typeString,
  integer: t.typeInteger,
  decimal: t.typeDecimal,
  float: t.typeDecimal,
  boolean: t.typeBoolean,
  date: t.typeDate,
  timestamp: t.typeTimestamp,
};
const typeLabel = (type: string) => TYPE_LABEL[type]?.() ?? type;

export function MyTableDetail({ id, label }: { id: string; label: string }) {
  useLocale();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<Section>("details");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<TableNotes | null>(null);
  const [saving, setSaving] = useState(false);
  const [aliasOf, setAliasOf] = useState<string | null>(null);

  const spec = useQuery({
    queryKey: ["datasets", "spec", id],
    queryFn: ({ signal }) => api.get<DatasetSpec>(`/datasets/${encodeURIComponent(id)}`, signal),
    retry: false,
  });
  const mine = useMyTables().data?.find((table) => table.id === id);
  const card = useSpaceCard(mine?.space_id);
  const versions = useVersions(id);
  const current = versions.data?.find((v) => v.is_current);
  const profile = useQuery({
    queryKey: ["table-profile", id, current?.version_id],
    enabled: !!current,
    queryFn: ({ signal }) =>
      api.get<TableProfile>(`/table-data/${encodeURIComponent(id)}/profile`, signal),
    retry: false,
  });

  if (spec.isPending) return <Skeleton className="m-4 h-64" />;
  if (!spec.data) return <Missing />;
  const definition = spec.data;
  const notes = editing ?? notesOf(definition);
  const physical = new Map(profile.data?.columns.map((c) => [c.name, c]));
  const rows = profile.data?.rows ?? mine?.rows ?? null;
  const columns = definition.columns.filter((c) =>
    matches(query, c.column, notes.columns[c.column]?.label, notes.columns[c.column]?.description),
  );
  const at = (value: string | null | undefined) => (value ? formatInstant(value) : "");

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const outcome = await saveTableNotes(
        { id, name: definition.name, space_id: definition.space_id },
        editing,
      );
      if (outcome === "legacy") return void toast.error(st.notesLegacy());
      if (outcome === "draft_only") return void toast.error(st.notesDraftOnly());
      toast.success(outcome === "requested" ? st.notesRequested() : st.notesApplied());
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ["datasets"] });
    } catch (error) {
      if (error instanceof ApplyCancelled) return;
      toast.error(st.notesFailed(error instanceof Error ? error.message : String(error)));
    } finally {
      setSaving(false);
    }
  };
  const patch = (next: Partial<TableNotes>) => setEditing({ ...notes, ...next });
  const patchColumn = (column: string, next: Partial<TableNotes["columns"][string]>) =>
    patch({ columns: { ...notes.columns, [column]: { ...notes.columns[column]!, ...next } } });

  const nav: [Section, string][] = [
    ["details", st.tableDetails()],
    ["preview", st.dataPreview()],
    ["features", st.tableFeatures()],
  ];
  const text = (value: string) =>
    value ? (
      <p className="px-4 py-3 text-sm whitespace-pre-wrap">{value}</p>
    ) : (
      <p className="text-muted-foreground px-4 py-3 text-sm">{st.notFilled()}</p>
    );

  return (
    <DetailShell
      title={definition.name || label}
      code={codeOfInstance(id)}
      actions={
        editing ? (
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" disabled={saving} onClick={() => setEditing(null)}>
              {translate("common:cancel")}
            </Button>
            <Button
              size="sm"
              disabled={saving}
              data-action="table-notes-save"
              onClick={() => void save()}
            >
              {translate("common:save")}
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            data-action="table-notes-edit"
            onClick={() => {
              setSection("details");
              setEditing(notesOf(definition));
            }}
          >
            <Pencil /> {translate("common:edit")}
          </Button>
        )
      }
      aside={
        <nav
          aria-label={st.tableDetails()}
          className="flex w-28 shrink-0 flex-col gap-0.5 border-r p-2 @2xl:w-36"
        >
          {nav.map(([key, name]) => (
            <button
              key={key}
              type="button"
              aria-current={section === key ? "page" : undefined}
              data-section={key}
              className={cn(
                "hover:bg-muted rounded-md px-2 py-1.5 text-left text-sm",
                section === key && "bg-muted font-medium",
              )}
              onClick={() => setSection(key)}
            >
              {name}
            </button>
          ))}
        </nav>
      }
    >
      {section === "details" ? (
        <>
          {editing ? (
            <p className="text-muted-foreground mb-3 text-xs">{st.editNotesHelp()}</p>
          ) : null}
          <Card title={st.basicInfo()}>
            <InfoGrid
              rows={[
                [
                  st.tableSource(),
                  mine?.uploaded_at || definition.uploads ? st.sourceUpload() : "",
                ],
                [st.creator(), <UserRef key="u" id={mine?.created_by} {...card} />],
                [st.createdAt(), at(mine?.created_at)],
                [st.spaceLabel(), mine?.space_name ?? ""],
                [
                  st.code(),
                  <span key="c" className="font-mono text-xs">
                    {codeOfInstance(id)}
                  </span>,
                ],
                [
                  st.physicalTable(),
                  <span key="t" className="font-mono text-xs">
                    {definition.table}
                  </span>,
                ],
                [st.rowCount(), rows == null ? "" : rows.toLocaleString()],
                [st.updatedAt(), at(current?.created_at)],
              ]}
            />
          </Card>
          <Card title={st.tableNote()}>
            {editing ? (
              <div className="p-3">
                <Textarea
                  value={notes.description}
                  rows={2}
                  aria-label={st.tableNote()}
                  onChange={(event) => patch({ description: event.target.value })}
                />
              </div>
            ) : (
              text(notes.description)
            )}
          </Card>
          <Card
            title={
              <span className="flex items-center gap-1">
                {st.tableKnowledge()}
                <HelpTip side="right">{st.tableKnowledgeHelp()}</HelpTip>
              </span>
            }
          >
            {editing ? (
              <div className="p-3">
                <Textarea
                  value={notes.knowledge}
                  rows={5}
                  maxLength={4000}
                  placeholder={st.tableKnowledgeHelp()}
                  aria-label={st.tableKnowledge()}
                  data-slot="table-knowledge"
                  onChange={(event) => patch({ knowledge: event.target.value })}
                />
              </div>
            ) : (
              text(notes.knowledge)
            )}
          </Card>
          <Card
            title={
              <>
                {st.fields()}{" "}
                <span className="text-muted-foreground text-xs font-normal">
                  {st.fieldTotal(definition.columns.length)}
                </span>
              </>
            }
            extra={<FieldSearch value={query} onChange={setQuery} />}
          >
            <FieldTable
              head={[
                st.fieldKey(),
                st.fieldTitle(),
                st.physicalType(),
                st.logicalType(),
                st.valueAliases(),
                st.fieldNote(),
              ]}
              rows={columns.map((c) => {
                const col = notes.columns[c.column] ?? { label: "", description: "" };
                const aliases = Object.keys(notes.valueLabels[c.column] ?? {}).length;
                return [
                  <span key="k" className="font-mono text-xs">
                    {c.column}
                  </span>,
                  editing ? (
                    <Input
                      key="l"
                      className="h-7 min-w-28 text-xs"
                      value={col.label}
                      maxLength={200}
                      aria-label={`${st.fieldTitle()} · ${c.column}`}
                      onChange={(event) => patchColumn(c.column, { label: event.target.value })}
                    />
                  ) : (
                    <span key="l" className="whitespace-nowrap">
                      {col.label || "-"}
                    </span>
                  ),
                  <span key="p" className="text-muted-foreground font-mono text-xs">
                    {physical.get(c.column)?.physical_type || "-"}
                  </span>,
                  <Badge key="t" variant="outline">
                    {typeLabel(c.type)}
                  </Badge>,
                  editing || aliases ? (
                    <Button
                      key="a"
                      size="xs"
                      variant="ghost"
                      className="text-primary h-auto px-1 py-0"
                      data-action="table-value-labels"
                      onClick={() => setAliasOf(c.column)}
                    >
                      {editing ? st.aliasEnter() : st.aliasView()}
                      {aliases ? ` · ${st.aliasCount(aliases)}` : ""}
                    </Button>
                  ) : (
                    <span key="a" className="text-muted-foreground">
                      -
                    </span>
                  ),
                  editing ? (
                    <Input
                      key="d"
                      className="h-7 min-w-40 text-xs"
                      value={col.description}
                      maxLength={500}
                      aria-label={`${st.fieldNote()} · ${c.column}`}
                      onChange={(event) =>
                        patchColumn(c.column, { description: event.target.value })
                      }
                    />
                  ) : (
                    <span key="d" className="text-muted-foreground">
                      {col.description || "-"}
                    </span>
                  ),
                ];
              })}
            />
          </Card>
        </>
      ) : section === "preview" ? (
        <Card title={st.dataPreview()}>
          {current ? (
            <div className="flex h-[30rem] min-h-0 flex-col p-3" data-slot="table-preview">
              <VersionTableSample
                assetId={id}
                versionId={current.version_id}
                number={0}
                imported={false}
                bare
              />
            </div>
          ) : (
            <p className="text-muted-foreground px-4 py-6 text-center text-xs">
              {versions.isPending ? st.loading() : st.noVersion()}
            </p>
          )}
        </Card>
      ) : (
        <Card
          title={
            <span className="flex items-center gap-1">
              {st.tableFeatures()}
              <HelpTip side="right">{st.profileHelp()}</HelpTip>
            </span>
          }
          extra={
            profile.data ? (
              <span className="text-muted-foreground text-xs">
                {st.tableRows(profile.data.rows.toLocaleString())}
              </span>
            ) : null
          }
        >
          {!current ? (
            <p className="text-muted-foreground px-4 py-6 text-center text-xs">
              {versions.isPending ? st.loading() : st.noVersion()}
            </p>
          ) : profile.isError ? (
            <p className="text-destructive px-4 py-6 text-xs break-words">
              {st.profileFailed(profile.error.message)}
            </p>
          ) : !profile.data ? (
            <Skeleton className="m-4 h-40" />
          ) : (
            <div data-slot="table-features">
              <FieldTable
                head={[
                  st.fieldKey(),
                  st.fieldTitle(),
                  st.logicalType(),
                  st.nullRate(),
                  st.distinctCount(),
                  st.minValue(),
                  st.maxValue(),
                  st.sampleValues(),
                ]}
                rows={profile.data.columns.map((c) => [
                  <span key="k" className="flex items-center gap-1 font-mono text-xs">
                    {c.name}
                    {c.unique ? (
                      <Badge
                        variant="secondary"
                        className="px-1 py-0 text-[10px]"
                        title={st.uniqueColumn()}
                      >
                        key
                      </Badge>
                    ) : null}
                  </span>,
                  <span key="l" className="whitespace-nowrap">
                    {c.label}
                  </span>,
                  <span key="t">{typeLabel(c.type)}</span>,
                  <span key="n" className="tabular-nums">
                    {profile.data.rows
                      ? `${((c.nulls / profile.data.rows) * 100).toFixed(1)}%`
                      : "-"}
                  </span>,
                  <span key="d" className="tabular-nums">
                    {c.distinct.toLocaleString()}
                  </span>,
                  <span key="min" className="font-mono text-xs">
                    {c.min == null ? "-" : String(c.min)}
                  </span>,
                  <span key="max" className="font-mono text-xs">
                    {c.max == null ? "-" : String(c.max)}
                  </span>,
                  <span key="s" className="text-muted-foreground text-xs">
                    {(c.examples ?? []).map((v) => String(v)).join("、") || "-"}
                  </span>,
                ])}
              />
            </div>
          )}
        </Card>
      )}
      {aliasOf ? (
        <AliasDialog
          column={aliasOf}
          labels={notes.valueLabels[aliasOf] ?? {}}
          examples={physical.get(aliasOf)?.examples ?? []}
          editable={!!editing}
          onClose={() => setAliasOf(null)}
          onSave={(labels) => {
            patch({ valueLabels: { ...notes.valueLabels, [aliasOf]: labels } });
            setAliasOf(null);
          }}
        />
      ) : null}
    </DetailShell>
  );
}


function AliasDialog({
  column,
  labels,
  examples,
  editable,
  onClose,
  onSave,
}: {
  column: string;
  labels: Record<string, string>;
  examples: TableProfile["columns"][number]["examples"];
  editable: boolean;
  onClose: () => void;
  onSave: (labels: Record<string, string>) => void;
}) {

  const initial = Object.entries(labels);
  const [rows, setRows] = useState<[string, string][]>(
    initial.length || !editable
      ? initial
      : (examples ?? []).filter((v) => v != null).map((v) => [String(v), ""]),
  );
  const set = (i: number, at: 0 | 1, value: string) =>
    setRows(rows.map((row, j) => (j === i ? (at ? [row[0], value] : [value, row[1]]) : row)));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{st.aliasTitle(column)}</DialogTitle>
          <DialogDescription>{st.aliasHelp()}</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-80 gap-1.5 overflow-y-auto">
          {rows.length ? (
            <div className="text-muted-foreground grid grid-cols-[1fr_1.5fr_auto] gap-2 text-xs">
              <span>{st.aliasValue()}</span>
              <span>{st.aliasLabel()}</span>
              <span className="w-7" />
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">{st.aliasNone()}</p>
          )}
          {rows.map(([value, label], i) =>
            editable ? (
              <div key={i} className="grid grid-cols-[1fr_1.5fr_auto] gap-2">
                <Input
                  className="h-8 font-mono text-xs"
                  value={value}
                  maxLength={200}
                  aria-label={st.aliasValue()}
                  onChange={(event) => set(i, 0, event.target.value)}
                />
                <Input
                  className="h-8 text-xs"
                  value={label}
                  maxLength={200}
                  aria-label={st.aliasLabel()}
                  onChange={(event) => set(i, 1, event.target.value)}
                />
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label={translate("common:downloads.delete")}
                  onClick={() => setRows(rows.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </div>
            ) : (
              <div key={i} className="grid grid-cols-[1fr_1.5fr_auto] gap-2 text-sm">
                <span className="font-mono text-xs">{value}</span>
                <span>{label}</span>
                <span className="w-7" />
              </div>
            ),
          )}
          {editable && rows.length < 200 ? (
            <Button
              size="sm"
              variant="ghost"
              className="justify-self-start"
              onClick={() => setRows([...rows, ["", ""]])}
            >
              <Plus /> {st.aliasAdd()}
            </Button>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {translate("common:cancel")}
          </Button>
          {editable ? (
            <Button
              data-action="value-labels-ok"
              onClick={() =>

                onSave(Object.fromEntries(rows.filter(([v, l]) => v.trim() && l.trim())))
              }
            >
              {translate("common:confirm")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
