"use client";
import { localizedRecordField } from "@/i18n/record-text";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { Trash2 } from "@/components/icons/animated";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  CollectionTableCandidate,
  CubeBinding,
  DatasetSpec,
  SemanticModelDraft,
} from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { useCollectionSnapshots } from "@/lib/hooks";
import { t } from "@/lib/model-editor-text";
import { cubes, latestCandidate, patchCube, renameCube, uniqueName } from "@/lib/semantic-model";

import { IdentifierInput, RenameConfirm, renameImpact, type PendingRename } from "./member-fields";
import { WarehouseSqlDialog } from "./warehouse-sql-dialog";
import { useDirectConnections } from "./warehouse-tables";





export function CubeEditDialog({
  draft,
  spaceId,
  name,
  dataset,
  candidates,
  disabled,
  onClose,
  onRemove,
  onChange,
  onRenamed,
}: {
  draft: SemanticModelDraft;

  spaceId: string | null | undefined;

  name: string | null;
  dataset: DatasetSpec | undefined;
  candidates: CollectionTableCandidate[];
  disabled: boolean;
  onClose: () => void;

  onRemove: (name: string) => void;
  onChange: (d: SemanticModelDraft) => void;
  onRenamed: (to: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const [pending, setPending] = useState<PendingRename | null>(null);
  const cube = cubes(draft).find((c) => c.name === name);
  const renameTo = (to: string) => {
    if (!name) return;
    const next = renameCube(draft, name, to);
    const commit = () => {
      onChange(next);
      onRenamed(to);
    };
    const lines = renameImpact(draft, next);
    if (lines.length) setPending({ lines, commit });
    else commit();
  };
  return (
    <>
      <Dialog open={!!cube} onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{translate("host:m_f42b3b863502")}</DialogTitle>
            <DialogDescription>{t.editTableHint(name ?? "")}</DialogDescription>
          </DialogHeader>
          {cube && name ? (
            <div className="flex flex-col gap-3">
              <Field className="gap-1">
                <FieldLabel htmlFor="cube-edit-title" className="text-xs">
                  {translate("host:m_4587cc06a981")}
                </FieldLabel>
                <Input
                  id="cube-edit-title"
                  className="h-8"
                  placeholder={translate("host:m_c597468771bc", { v0: name })}
                  value={String(cube.title ?? "")}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange(patchCube(draft, name, { title: e.target.value || undefined }))
                  }
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field className="gap-1">
                  <FieldLabel htmlFor="cube-edit-name" className="text-xs">
                    {translate("host:m_2b018f9b1038")}
                  </FieldLabel>
                  <IdentifierInput
                    key={name}
                    id="cube-edit-name"
                    label={translate("host:m_2b018f9b1038")}
                    value={name}
                    disabled={disabled}
                    validate={(text) =>
                      uniqueName(draft, text) === text
                        ? ""
                        : translate("host:m_08774ff5f0c1", { v0: text })
                    }
                    onCommit={renameTo}
                  />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="cube-edit-role" className="text-xs">
                    {translate("host:m_d56e3ef4e1ea")}
                  </FieldLabel>
                  <Input
                    id="cube-edit-role"
                    size="sm"
                    className="h-7"
                    placeholder={translate("host:m_dce016e99098")}
                    value={draft.layout?.[name]?.role ?? ""}
                    disabled={disabled}
                    onChange={(e) =>
                      onChange({
                        ...draft,
                        layout: {
                          ...draft.layout,
                          [name]: { ...draft.layout?.[name], role: e.target.value },
                        },
                      })
                    }
                  />
                </Field>
              </div>
              <DataSource
                spaceId={spaceId}
                binding={draft.bindings?.[name]}
                dataset={dataset}
                candidates={candidates}
                disabled={disabled}
                onChange={(binding) =>
                  onChange({ ...draft, bindings: { ...draft.bindings, [name]: binding } })
                }
              />
            </div>
          ) : null}
          <DialogFooter className="sm:justify-between">
            <Button
              variant="ghost"
              className="text-destructive"
              disabled={disabled || !name}
              onClick={() => name && onRemove(name)}
            >
              <Trash2 /> {translate("host:m_4218d52ad841")}
            </Button>
            <Button variant="outline" onClick={onClose}>
              {translate("host:m_3fd47edce45b")}
            </Button>
          </DialogFooter>

          <RenameConfirm pending={pending} onClose={() => setPending(null)} />
        </DialogContent>
      </Dialog>
    </>
  );
}






function TableVersions({ collection, table }: { collection: string; table: string }) {
  const snapshots = useCollectionSnapshots(collection);
  const usable = (snapshots.data ?? []).flatMap((snapshot) => {
    const entry = snapshot.status === "ready" ? snapshot.tables?.[table] : undefined;
    return entry ? [{ snapshot, entry }] : [];
  });
  if (snapshots.isLoading) return null;
  if (!usable.length) return <p className="text-destructive">{translate("host:m_f79625c969d6")}</p>;
  return (
    <div className="flex flex-col gap-0.5" data-slot="table-versions">
      <span className="text-muted-foreground">{translate("host:m_7c1de15ed093")}</span>
      <ul className="flex flex-col gap-0.5">
        {usable.slice(0, 5).map(({ snapshot, entry }) => (
          <li key={snapshot.id} className="flex items-center gap-1.5">
            <span className="truncate">
              {translate("host:m_8823df54b07d", {
                v0: snapshot.number,
                v1: snapshot.definition_revision,
                v2: formatInstant(snapshot.finished_at ?? snapshot.created_at),
                v3: entry.rows ?? 0,
              })}
            </span>
            {snapshot.current ? (
              <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                {translate("host:m_ea0a4b5a42da")}
              </Badge>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-[11px]">{translate("host:m_4dc4b7f38994")}</p>
    </div>
  );
}

function DataSource({
  spaceId,
  binding,
  dataset,
  candidates,
  disabled,
  onChange,
}: {
  spaceId: string | null | undefined;
  binding: CubeBinding | undefined;
  dataset: DatasetSpec | undefined;
  candidates: CollectionTableCandidate[];
  disabled: boolean;
  onChange: (binding: CubeBinding) => void;
}) {
  const { locale: uiLocale } = useLocale();
  const { openPage } = usePageOpeningNavigation();


  const known = latestCandidate(candidates, binding);

  const targets = new Map<string, CollectionTableCandidate>();
  for (const c of candidates) {
    const key = `${c.collection_id}\0${c.table_id}`;
    if (c.available && !targets.has(key)) targets.set(key, c);
  }
  const options = [...targets.values()].filter(
    (c) => !(c.collection_id === binding?.collection_id && c.table_id === binding?.table_id),
  );
  const warehouse = !!binding?.registration_id;
  return (
    <section
      aria-label={translate("host:m_6e89737a00e1")}
      className="flex flex-col gap-2 rounded-md border p-2 text-xs"
    >
      <h4 className="text-muted-foreground font-medium">{translate("host:m_6e89737a00e1")}</h4>
      {!binding ? (
        <p className="text-destructive">{translate("host:m_7ade83bbf1ab")}</p>
      ) : warehouse && binding.sql ? (
        <WarehouseSql spaceId={spaceId} binding={binding} disabled={disabled} onChange={onChange} />
      ) : warehouse ? (

        <p className="font-mono">
          {binding.schema_name ? `${binding.schema_name}.` : ""}
          {binding.table}
        </p>
      ) : !binding.collection_id ? (
        <>
          <p>
            {translate("common:codeRepo.modelEditor.assetBinding")}
            {dataset?.name ?? binding.dataset_id}
          </p>
          <p className="text-muted-foreground"> {translate("host:m_61f1aa1c7bc1")} </p>
        </>
      ) : (
        <>
          <div className="flex items-center gap-1.5">

            <Button
              variant="link"
              size="xs"
              className="h-auto min-w-0 px-0 text-xs"
              title={translate("host:m_538e631c2596")}
              onClick={() =>
                openPage(
                  `/admin/collections/edit?id=${encodeURIComponent(binding.collection_id ?? "")}`,
                )
              }
            >
              <span className="truncate">{known?.collection_name ?? binding.collection_id}</span>
            </Button>
            <span className="text-muted-foreground">›</span>
            <span className="truncate">{known?.name ?? binding.table_id}</span>
          </div>
          {!known ? (
            <p className="text-destructive">
              {translate("common:codeRepo.modelEditor.tableUnavailable")}
            </p>
          ) : !known.available ? (
            <p className="text-destructive">{known.reason || translate("host:m_e541de456823")}</p>
          ) : null}
          {known?.direct ? (

            <p className="text-muted-foreground">{translate("host:m_71f893e8bc4c")}</p>
          ) : binding.table_id ? (
            <TableVersions collection={binding.collection_id} table={binding.table_id} />
          ) : null}
        </>
      )}
      {binding && !warehouse ? (
        <div className="flex flex-col gap-1 border-t pt-2">
          <span className="text-muted-foreground">
            {translate("common:codeRepo.modelEditor.rebind")}
          </span>
          <Select
            value=""
            disabled={disabled || !options.length}
            onValueChange={(v) => {
              const next = options.find((c) => `${c.collection_id}\0${c.table_id}` === v);
              if (next)
                onChange({
                  collection_id: next.collection_id,
                  definition_revision: next.definition_revision,
                  table_id: next.table_id,
                  version: null,
                });
            }}
          >
            <SelectTrigger
              size="sm"
              className="text-xs"
              aria-label={translate("host:m_4184b808e4a6")}
            >
              <SelectValue
                placeholder={
                  options.length
                    ? translate("host:m_01ead72ea8da")
                    : translate("host:m_d6d91381714b")
                }
              />
            </SelectTrigger>
            <SelectContent>
              {options.map((c) => (
                <SelectItem
                  key={`${c.collection_id}\0${c.table_id}`}
                  value={`${c.collection_id}\0${c.table_id}`}
                >
                  {c.collection_name} › {localizedRecordField(c, "name", uiLocale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </section>
  );
}


function WarehouseSql({
  spaceId,
  binding,
  disabled,
  onChange,
}: {
  spaceId: string | null | undefined;
  binding: CubeBinding;
  disabled: boolean;
  onChange: (binding: CubeBinding) => void;
}) {
  const { direct } = useDirectConnections(spaceId);
  const [editing, setEditing] = useState(false);

  const connection = direct.find((r) => r.id === binding.registration_id);
  return (
    <>
      <div className="flex items-center gap-1.5">
        <span className="text-muted-foreground">{t.warehouseSql()}</span>
        {connection ? <span className="truncate">· {connection.name}</span> : null}
        <Button
          className="ml-auto"
          size="xs"
          variant="outline"
          disabled={disabled || !connection || !spaceId}
          onClick={() => setEditing(true)}
        >
          {t.editSql()}
        </Button>
      </div>
      <pre className="bg-muted/40 max-h-32 overflow-auto rounded p-1.5 font-mono text-[11px] whitespace-pre-wrap">
        {binding.sql}
      </pre>
      {editing && connection && spaceId ? (
        <WarehouseSqlDialog
          spaceId={spaceId}
          connection={connection}
          initial={{ sql: binding.sql ?? "", primary_key: binding.primary_key ?? [] }}
          taken={new Set()}
          onClose={() => setEditing(false)}
          onDone={(table) => {
            onChange({
              ...binding,
              sql: table.sql,
              columns: table.columns,
              primary_key: table.primary_key,
            });
            setEditing(false);
          }}
        />
      ) : null}
    </>
  );
}
