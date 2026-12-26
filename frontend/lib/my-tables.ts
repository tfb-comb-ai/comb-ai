








import { api } from "./api";
import { applyChange } from "./apply-host";
import { codeOfInstance } from "./assistant/context-label";
import { applyStateOf, stashSaveMode } from "./code-apply";
import { draftPath, fetchResource } from "./code-change";
import { codeApi } from "./code-repo";
import type {
  CodeApplyRecord,
  CodeDraft,
  CodeRepoSummary,
  DatasetColumn,
  DatasetSpec,
  MyTable,
  SpaceSummary,
  UploadJob,
} from "./contracts.gen";
import { canConvertInto, nameKey, renamed, type ConvertTable } from "./sheet-convert";
import { realDeps, type ConvertDeps, type TableTask } from "./sheet-convert-run";


export type MyTableGroup = {
  spaceId: string | null;
  spaceName: string | null;
  kind: MyTable["space_kind"];
  tables: MyTable[];
};


export function groupMyTables(tables: readonly MyTable[], query = ""): MyTableGroup[] {
  const q = query.trim().toLocaleLowerCase();
  const groups = new Map<string, MyTableGroup>();
  for (const table of tables) {
    if (q && !`${table.name}\u0000${table.space_name ?? ""}`.toLocaleLowerCase().includes(q)) {
      continue;
    }
    const key = table.space_id ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        spaceId: table.space_id ?? null,
        spaceName: table.space_name ?? null,
        kind: table.space_kind ?? null,
        tables: [],
      };
      groups.set(key, group);
    }
    group.tables.push(table);
  }
  const rank = (g: MyTableGroup) => (g.kind === "personal" ? 0 : g.kind === "team" ? 1 : 2);
  return [...groups.values()].sort(
    (a, b) => rank(a) - rank(b) || (a.spaceName ?? "").localeCompare(b.spaceName ?? "", "zh-CN"),
  );
}


export function myTableActions(table: Pick<MyTable, "space_kind">): {
  copy: boolean;
  access: boolean;
} {
  return { copy: table.space_kind === "personal", access: table.space_kind === "team" };
}


export function copyTargets(spaces: readonly SpaceSummary[], admin: boolean): SpaceSummary[] {
  return spaces.filter((space) => space.kind === "team" && canConvertInto(space, admin));
}





export function copyPlan(
  source: Pick<DatasetSpec, "name" | "columns">,
  names: ReadonlySet<string>,
  name?: string,
): { name: string; columns: DatasetColumn[] } {
  const wanted = (name ?? source.name).trim() || source.name;
  const finalName = name === undefined ? renamed(wanted, names) : wanted;
  return { name: finalName, columns: (source.columns ?? []).map((c) => ({ ...c })) };
}


export const nameTaken = (name: string, names: ReadonlySet<string>) => names.has(nameKey(name));


export const copyKey = (sourceId: string) => `shuzi.tableCopy.v1:${sourceId}`;






export function retryImport(row: ConvertTable | undefined): TableTask | null {
  if (!row || row.stage !== "failed" || row.failure !== "import") return null;
  return {
    sheet: row.sheet,
    code: row.code,
    name: row.name,
    mode: "overwrite",
    stage: "created_pending",
  };
}





export function copyDeps(options: {
  sourceId: string;
  spaceId: string;
  review: boolean;
  signal?: AbortSignal;
}): ConvertDeps {
  const base = realDeps({
    spaceId: options.spaceId,
    review: options.review,

    file: () => Promise.reject(new Error("no file")),
    fileName: "",
    signal: options.signal,
  });
  return {
    ...base,
    upload: (payload, signal) =>
      api.post<UploadJob>(
        "/uploads/from-table",
        { source: options.sourceId, target: payload.dataset_id, mode: "full" },
        signal,
      ),
  };
}


export const MY_TABLES_KEY = ["datasets", "mine"] as const;
export const listMyTables = (signal?: AbortSignal) => api.get<MyTable[]>("/datasets/mine", signal);




export const STALE_DAYS = 90;


export const lastUsedOf = (table: Pick<MyTable, "last_used_at" | "uploaded_at">): string | null =>
  table.last_used_at ?? table.uploaded_at ?? null;


export function isStale(
  table: Pick<MyTable, "last_used_at" | "uploaded_at">,
  now: number = Date.now(),
): boolean {
  const at = lastUsedOf(table);
  if (!at) return false;
  const time = Date.parse(at);
  return Number.isFinite(time) && now - time > STALE_DAYS * 86_400_000;
}

export type DeleteOutcome = "applied" | "requested" | "legacy" | "draft_only";

export type DeleteDeps = {

  inRepo(spaceId: string, code: string): Promise<boolean>;

  applyState(spaceId: string): Promise<ReturnType<typeof applyStateOf>>;

  apply(args: {
    spaceId: string;
    code: string;
    name: string;
    review: boolean;

    edit?: (definition: Record<string, unknown>) => Record<string, unknown>;
  }): Promise<CodeApplyRecord | null>;

  legacyDelete(id: string): Promise<unknown>;
};

export const realDeleteDeps: DeleteDeps = {
  inRepo: async (spaceId, code) => !!(await fetchResource(spaceId, null, "table", code)),
  applyState: async (spaceId) => {
    const [repo, draft] = await Promise.all([
      api.get<CodeRepoSummary>(codeApi(spaceId)),
      api.get<CodeDraft | null>(draftPath(spaceId)),
    ]);
    return applyStateOf(repo, draft);
  },
  apply: ({ spaceId, code, name, review, edit }) =>
    applyChange({ spaceId, kind: "table", code, name, review, edit }),
  legacyDelete: (id) => api.delete(`/datasets/${encodeURIComponent(id)}`),
};






export async function deleteMyTable(
  table: Pick<MyTable, "id" | "name" | "space_id">,
  deps: DeleteDeps = realDeleteDeps,
): Promise<DeleteOutcome> {
  const spaceId = table.space_id ?? null;
  const code = codeOfInstance(table.id);
  if (!spaceId || !(await deps.inRepo(spaceId, code))) {
    await deps.legacyDelete(table.id);
    return "legacy";
  }
  const state = await deps.applyState(spaceId);
  if (stashSaveMode(state, "table", code) === "draft") return "draft_only";
  const record = await deps.apply({ spaceId, code, name: table.name, review: state.review });
  return record?.state === "pending_review" ? "requested" : "applied";
}




export type TableNotes = {
  description: string;
  knowledge: string;
  columns: Record<string, { label: string; description: string }>;
  valueLabels: Record<string, Record<string, string>>;
};

export function notesOf(spec: DatasetSpec): TableNotes {
  return {
    description: spec.description ?? "",
    knowledge: spec.knowledge ?? "",
    columns: Object.fromEntries(
      spec.columns.map((c) => [
        c.column,
        { label: c.label ?? "", description: c.description ?? "" },
      ]),
    ),
    valueLabels: spec.value_labels ?? {},
  };
}





export function withNotes(
  definition: Record<string, unknown>,
  notes: TableNotes,
): Record<string, unknown> {
  const columns = (definition.columns as DatasetColumn[] | undefined) ?? [];
  const names = new Set(columns.map((c) => c.column));
  const valueLabels: Record<string, Record<string, string>> = {};
  for (const [column, labels] of Object.entries(notes.valueLabels)) {
    if (!names.has(column)) continue;
    const kept = Object.entries(labels)
      .map(([value, label]) => [value.trim(), label.trim()] as const)
      .filter(([value]) => value);
    if (kept.length) valueLabels[column] = Object.fromEntries(kept);
  }
  const next: Record<string, unknown> = {
    ...definition,
    description: notes.description.trim(),
    knowledge: notes.knowledge.trim(),
    value_labels: valueLabels,
    columns: columns.map((c) => {
      const edited = notes.columns[c.column];
      return edited
        ? { ...c, label: edited.label.trim(), description: edited.description.trim() }
        : c;
    }),
  };
  return next;
}

export type NotesOutcome = DeleteOutcome;





export async function saveTableNotes(
  table: Pick<MyTable, "id" | "name" | "space_id">,
  notes: TableNotes,
  deps: DeleteDeps = realDeleteDeps,
): Promise<NotesOutcome> {
  const spaceId = table.space_id ?? null;
  const code = codeOfInstance(table.id);
  if (!spaceId || !(await deps.inRepo(spaceId, code))) return "legacy";
  const state = await deps.applyState(spaceId);
  if (stashSaveMode(state, "table", code) === "draft") return "draft_only";
  const record = await deps.apply({
    spaceId,
    code,
    name: table.name,
    review: state.review,
    edit: (definition) => withNotes(definition, notes),
  });
  return record?.state === "pending_review" ? "requested" : "applied";
}
