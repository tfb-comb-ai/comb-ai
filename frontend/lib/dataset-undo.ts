
import { translate } from "@/i18n/runtime";

import type { DatasetCollectionDraft, DatasetTableEntry } from "./contracts.gen";
import { fromClip, toClip } from "./editor-shortcuts";
import { listChanges } from "./undo-history";
import { changePhrases, joinPhrases, NOUN } from "./undo-labels";

export function describeDatasetChange(
  before: DatasetCollectionDraft | null | undefined,
  after: DatasetCollectionDraft | null | undefined,
): string {

  const label = new Map(
    [...(before?.tables ?? []), ...(after?.tables ?? [])].map((t) => [t.id, t.name || t.id]),
  );
  const changes = listChanges(before?.tables ?? [], after?.tables ?? [], (t) => t.id);
  const named = (ids: string[]) => ids.map((id) => label.get(id) ?? id);
  return joinPhrases(
    changePhrases(NOUN.table(), {
      added: named(changes.added),
      removed: named(changes.removed),
      changed: named(changes.changed),
    }),
    translate("host:m_fe4140c1505d"),
  );
}

export function copyDatasetTable(
  draft: DatasetCollectionDraft,
  tableId: string | null,
): string | null {
  const table = draft.tables?.find((t) => t.id === tableId);
  return table ? toClip("dataset.table", table) : null;
}


export function pasteDatasetTable(
  draft: DatasetCollectionDraft,
  text: string,
): { draft: DatasetCollectionDraft; id: string; name: string } | null {
  const table = fromClip<DatasetTableEntry>(text, "dataset.table");
  if (!table?.id) return null;
  const tables = draft.tables ?? [];
  let id = table.id;
  for (let n = 2; tables.some((t) => t.id === id); n++) id = `${table.id}_${n}`;
  const base = table.name || table.id;
  let name = base;
  for (let n = 2; tables.some((t) => t.name === name); n++) name = `${base} ${n}`;
  return {
    id,
    name,
    draft: { ...draft, tables: [...tables, { ...structuredClone(table), id, name }] },
  };
}
