import { translate } from "@/i18n/runtime";











import { baseOf } from "./code-change";
import { sameDefinition } from "./code-stash";
import type {
  CodeIssue,
  CodeResourceDocument,
  CollectionBuildJob,
  CollectionJobRecord,
  CollectionSnapshotRecord,
  CollectionTableCandidate,
  CubeBinding,
  DatasetCollectionDraft,
  DatasetCollectionRecord,
  DatasetColumn,
  DatasetTableEntry,
  SnapshotTable,
  SqlInput,
} from "./contracts.gen";
import { DATE_TABLE_COLUMNS, type DateTableGrain } from "./date-table.gen";


type EntrySource = DatasetTableEntry["source"];



export type SelectableSourceKind = "table_asset" | "upload" | "date_table" | "sql" | "python";
type GatedSourceKind = "connection_table" | "workflow_output";

export interface SourceKindOption {
  kind: SelectableSourceKind | GatedSourceKind;
  label: string;
  disabled: boolean;
  reason?: string;
}










export const SOURCE_KIND_OPTIONS: SourceKindOption[] = [
  {
    kind: "table_asset",
    get label() {
      return translate("host:m_60f9d3bea660");
    },
    disabled: false,
  },
  {
    kind: "upload",
    get label() {
      return translate("host:m_bb5caa9c5976");
    },
    disabled: false,
  },
  {
    kind: "date_table",
    get label() {
      return translate("host:m_c0cff6d9222c");
    },
    disabled: false,
  },
  {
    kind: "sql",
    get label() {
      return translate("host:m_6369c8800ff1");
    },
    disabled: false,
  },
  {
    kind: "python",
    get label() {
      return translate("common:codeRepo.datasetEditor.python.label");
    },
    disabled: false,
  },
  {
    kind: "connection_table",
    get label() {
      return translate("host:m_b4766414fcf0");
    },
    disabled: true,
    get reason() {
      return translate("host:m_b0a2914491ab");
    },
  },
  {
    kind: "workflow_output",
    get label() {
      return translate("host:m_dd65f096a475");
    },
    disabled: true,
    get reason() {
      return translate("host:m_bb674a5b0131");
    },
  },
];

export function isSelectableSourceKind(kind: string): kind is SelectableSourceKind {
  return SOURCE_KIND_OPTIONS.some((o) => o.kind === kind && !o.disabled);
}



const tp = (key: string) => translate(`common:codeRepo.datasetEditor.python.${key}`);

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;



const SQL_ALIAS = /^[\p{L}_][\p{L}\p{N}_]*$/u;

export function blankEntry(): DatasetTableEntry {
  return {
    id: "",
    name: "",
    description: "",
    source: { kind: "table_asset", table_asset_id: "" },
  };
}



const ID_BASE: Record<SelectableSourceKind, string> = {
  table_asset: "table",
  upload: "upload",
  date_table: "calendar",
  sql: "sql_table",
  python: "python_table",
};

function uniqueTableId(base: string, tables: DatasetTableEntry[]): string {
  const taken = new Set(tables.map((t) => t.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}


export function dateTableColumns(grain: DateTableGrain): DatasetColumn[] {
  return DATE_TABLE_COLUMNS[grain].map((c) => ({
    column: c.column,
    type: c.type,
    label: c.label,
    description: c.description,
    nullable: false,
  }));
}

const sameColumns = (a: DatasetColumn[] | undefined, b: DatasetColumn[]) =>
  JSON.stringify(a ?? []) === JSON.stringify(b);





export function withDateGrain(entry: DatasetTableEntry, grain: DateTableGrain): DatasetTableEntry {
  if (entry.source.kind !== "date_table") return entry;
  const previous = entry.source.grain ?? "day";
  const untouched = sameColumns(entry.columns, dateTableColumns(previous));
  return {
    ...entry,
    source: { ...entry.source, grain },
    ...(untouched ? { columns: dateTableColumns(grain) } : {}),
  };
}

export function createTableEntry(
  kind: SelectableSourceKind,
  tables: DatasetTableEntry[],
): DatasetTableEntry {
  const base =
    kind === "sql"
      ? translate("host:m_6369c8800ff1")
      : kind === "python"
        ? translate("common:codeRepo.datasetEditor.python.label")
        : kind === "upload"
          ? translate("host:m_e5026085f8f9")
          : kind === "date_table"
            ? translate("host:m_e0a45abebda9")
            : translate("host:m_32c8685aa67b");
  let name = base;
  for (let n = 2; tables.some((t) => t.name === name); n++) name = `${base} ${n}`;
  return {
    ...blankEntry(),
    id: uniqueTableId(ID_BASE[kind], tables),
    name,
    source: defaultSourceFor(kind),


    storage_mode: kind === "table_asset" ? "query_ref" : "materialized",
    readiness: kind === "table_asset" ? "ready" : "never_refreshed",

    ...(kind === "date_table" ? { columns: dateTableColumns("day"), grain: ["date_key"] } : {}),
  };
}

export interface CollectionIssue {

  tableId: string;
  text: string;
}









export function collectionDraftIssues(draft: DatasetCollectionDraft): CollectionIssue[] {
  const tables = draft.tables ?? [];
  return [
    ...(!draft.name.trim() ? [{ tableId: "", text: translate("host:m_a6f9d7aae623") }] : []),
    ...tables.flatMap((entry, index) => [
      ...validateEntryDraft(entry, {
        ids: tables.filter((_, i) => i !== index).map((t) => t.id),
        names: tables.filter((_, i) => i !== index).map((t) => t.name),
      }).map((issue) => ({
        tableId: entry.id,
        text: `${entry.name || entry.id}：${issue.message}`,
      })),

    ]),
  ];
}


export function collectionLiveStatus(record: DatasetCollectionRecord): string {
  return record.published_revision == null
    ? translate("common:codeRepo.platform.liveStatus.none")
    : translate("common:codeRepo.platform.liveStatus.live", {
        revision: record.published_revision,
      });
}


export function defaultSourceFor(kind: SelectableSourceKind, current?: EntrySource): EntrySource {


  if (kind === "sql") return current?.kind === "sql" ? current : { kind, sql: "", inputs: [] };
  if (kind === "python")
    return current?.kind === "python"
      ? current
      : {
          kind,
          code: "def handle(inputs):\n    # inputs: {别名: [行, …]}，返回行的列表\n    return []\n",
          inputs: [],
        };
  if (kind === "table_asset") {
    return { kind, table_asset_id: current?.kind === "table_asset" ? current.table_asset_id : "" };
  }
  if (kind === "upload") {
    return {
      kind,
      upload_id: current?.kind === "upload" ? current.upload_id : "",
      sheet: current?.kind === "upload" ? (current.sheet ?? "") : "",
    };
  }


  const year = new Date().getFullYear();
  return {
    kind,
    start: current?.kind === "date_table" ? current.start : `${year}-01-01`,
    end: current?.kind === "date_table" ? current.end : `${year}-12-31`,
    grain: current?.kind === "date_table" ? (current.grain ?? "day") : "day",
  };
}








export function suggestAlias(name: string, taken: string[]): string {
  const used = new Set(taken.map((item) => item.toLowerCase()));
  const base = IDENTIFIER.test(name) && !name.toLowerCase().startsWith("__shuzi_") ? name : "t";
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}${n}`.toLowerCase())) return `${base}${n}`;
}









export function previewPageCount(
  total: number | null,
  matched: number | null | undefined,
  pageSize: number,
  filtered: boolean,
  availableRows = 0,
): number {
  const rows = total === null ? availableRows : filtered ? (matched ?? 0) : total;
  return Math.max(1, Math.ceil(rows / Math.max(1, pageSize)));
}


export function previewPageCacheVersion(
  complete: boolean,
  availableRows: number,
  page: number,
  pageSize: number,
): number | "complete" {
  return complete ? "complete" : Math.min(availableRows, page * pageSize);
}


export function previewJobAfterCancel(
  previous: CollectionJobRecord | undefined,
  response: CollectionJobRecord,
): CollectionJobRecord {
  return { ...response, result: response.result ?? previous?.result ?? null };
}


export function inputsOf(source: EntrySource): SqlInput[] {
  return source.kind === "sql" || source.kind === "python" ? (source.inputs ?? []) : [];
}





export function previewDefinitionKey(draft: DatasetCollectionDraft): string {
  const input = (item: SqlInput) => ({
    alias: item.alias,
    ...(item.table_id ? { table_id: item.table_id } : {}),
    ...(item.table_asset_id ? { table_asset_id: item.table_asset_id } : {}),
  });
  const source = (value: EntrySource): unknown => {
    if (value.kind === "sql")
      return {
        kind: "sql",
        sql: value.sql,
        inputs: (value.inputs ?? []).map(input),
        externals: (value.externals ?? []).map((item) => ({
          alias: item.alias,
          connection_id: item.connection_id,
          sql: item.sql,
          max_rows: item.max_rows ?? 100_000,
        })),
        query_context: value.query_context
          ? {
              connection_id: value.query_context.connection_id,
              schema_name: value.query_context.schema_name ?? "",
            }
          : null,

        ...(Object.keys(value.wide_decimals ?? {}).length
          ? { wide_decimals: value.wide_decimals }
          : {}),
      };
    if (value.kind === "python")
      return {
        kind: "python",
        code: value.code,
        inputs: (value.inputs ?? []).map(input),
        timeout_seconds: value.timeout_seconds ?? 300,
        memory_mb: value.memory_mb ?? 1024,
      };
    if (value.kind === "date_table")
      return {
        kind: "date_table",
        start: value.start,
        end: value.end,
        grain: value.grain ?? "day",
      };
    if (value.kind === "upload")
      return { kind: "upload", upload_id: value.upload_id, sheet: value.sheet ?? "" };
    if ("table_asset_id" in value)
      return { kind: "table_asset", table_asset_id: value.table_asset_id };
    return value;
  };
  return JSON.stringify(
    (draft.tables ?? []).map((table) => ({
      id: table.id,
      source: source(table.source),
      prep_steps: table.prep_steps ?? [],
    })),
  );
}

export interface SqlInputCandidate {
  table: DatasetTableEntry;
  disabled: boolean;
  reason?: string;
}














export function sqlInputCandidates(
  tables: DatasetTableEntry[],
  tableId: string,
): SqlInputCandidate[] {
  const consumers = new Map<string, string[]>();
  for (const table of tables)
    for (const input of inputsOf(table.source))


      if (input.table_id)
        consumers.set(input.table_id, [...(consumers.get(input.table_id) ?? []), table.id]);
  const dependents = new Set<string>();
  const queue = [tableId];
  while (queue.length)
    for (const id of consumers.get(queue.shift()!) ?? [])
      if (!dependents.has(id)) {
        dependents.add(id);
        queue.push(id);
      }
  return tables
    .filter((table) => table.id !== tableId)
    .map((table) =>
      dependents.has(table.id)
        ? {
            table,
            disabled: true,
            reason: translate("host:m_bb42c3e43c5d"),
          }
        : { table, disabled: false },
    );
}

export interface EntryDraftIssue {
  field: "id" | "name" | "source";
  message: string;
}








export function validateEntryDraft(
  entry: DatasetTableEntry,
  siblings: { ids: string[]; names: string[] },
): EntryDraftIssue[] {
  const issues: EntryDraftIssue[] = [];

  if (!entry.id.trim()) {
    issues.push({ field: "id", message: translate("host:m_6b5890cce182") });
  } else if (!IDENTIFIER.test(entry.id)) {
    issues.push({ field: "id", message: translate("host:m_39a3f3948179") });
  } else if (siblings.ids.includes(entry.id)) {
    issues.push({ field: "id", message: translate("host:m_142d82bafdbe", { v0: entry.id }) });
  }

  if (!entry.name.trim()) {
    issues.push({ field: "name", message: translate("host:m_e83654164a44") });
  } else if (siblings.names.includes(entry.name)) {
    issues.push({
      field: "name",
      message: translate("host:m_17249007918e", { v0: entry.name }),
    });
  }

  const source = entry.source;
  if (source.kind === "table_asset" && !source.table_asset_id.trim()) {
    issues.push({ field: "source", message: translate("host:m_7095aef2d685") });
  } else if (source.kind === "sql" || source.kind === "python") {
    const python = source.kind === "python";
    if (source.kind === "python") {

      if (!source.code.includes("def handle"))
        issues.push({ field: "source", message: tp("handleMissing") });
      if (entry.storage_mode !== "materialized")
        issues.push({ field: "source", message: tp("materializedOnly") });
    } else if (source.kind === "sql") {

      if (!source.query_context && !(source.inputs ?? []).length)
        issues.push({
          field: "source",
          message: translate("host:m_8e5c26e8478a"),
        });
      if (!source.sql.trim())
        issues.push({ field: "source", message: translate("host:m_2bf201ff9e70") });
    }

    const aliases = new Set<string>();
    for (const input of source.inputs ?? []) {
      if (
        !SQL_ALIAS.test(input.alias) ||
        input.alias.toLowerCase().startsWith("__shuzi_") ||
        aliases.has(input.alias.toLowerCase())
      )
        issues.push({
          field: "source",
          message: python ? tp("aliasInvalid") : translate("host:m_4f79e153dd9d"),
        });
      aliases.add(input.alias.toLowerCase());
      if (!input.table_id && !input.table_asset_id)
        issues.push({
          field: "source",
          message: python ? tp("inputUnbound") : translate("host:m_f0043980f372"),
        });
      if (input.table_id && !siblings.ids.includes(input.table_id))
        issues.push({
          field: "source",
          message: python ? tp("inputMissing") : translate("host:m_4d7a614ecc1f"),
        });
    }
  } else if (source.kind === "date_table") {
    if (!source.start || !source.end) {
      issues.push({ field: "source", message: translate("host:m_535bd7538552") });
    } else if (source.end < source.start) {
      issues.push({ field: "source", message: translate("host:m_e630926a56e2") });
    }
  }

  return issues;
}



export interface EditorState {
  draft: DatasetCollectionDraft | null;

  base: Record<string, string>;
  baseline?: string;

  issues: CodeIssue[];

  conflict: string | null;
}

export const initialEditorState: EditorState = {
  draft: null,
  base: {},
  issues: [],
  conflict: null,
};


export const draftOf = (document: CodeResourceDocument): DatasetCollectionDraft | null =>
  document.definition as DatasetCollectionDraft | null;

const fromDocument = (
  document: CodeResourceDocument,
  fallback: DatasetCollectionDraft | null = null,
): EditorState => {
  const draft = draftOf(document) ?? fallback;
  return {
    draft,
    base: baseOf(document),
    baseline: draft ? JSON.stringify(draft) : undefined,
    issues: document.issues,
    conflict: null,
  };
};

export type EditorAction =
  | { type: "loaded"; document: CodeResourceDocument }
  | { type: "edit"; draft: DatasetCollectionDraft; base?: Record<string, string> }
  | {
      type: "sourceChanged";
      tableId: string;
      source: EntrySource | ((current: EntrySource) => EntrySource);
    }
  | { type: "saveSuccess"; document: CodeResourceDocument; submitted: DatasetCollectionDraft }
  | { type: "saveConflict"; message: string }
  | { type: "dismissConflict" }
  | { type: "discardForServerVersion"; document: CodeResourceDocument }
  | {
      type: "resume";
      saved: { definition: unknown; base: Record<string, string> };
      document: CodeResourceDocument;
    };














export function reduceCollectionEditor(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case "loaded": {


      if (
        state.draft &&
        JSON.stringify(state.draft) !== state.baseline &&
        JSON.stringify(draftOf(action.document)) !== JSON.stringify(state.draft)
      )
        return state;

      if (
        state.draft &&
        !draftOf(action.document) &&
        JSON.stringify(Object.entries(baseOf(action.document)).sort()) ===
          JSON.stringify(Object.entries(state.base).sort())
      )
        return { ...state, issues: action.document.issues };
      return fromDocument(action.document);
    }
    case "edit":

      return { ...state, draft: action.draft, ...(action.base && { base: action.base }) };
    case "sourceChanged":
      if (!state.draft) return state;
      return {
        ...state,
        draft: {
          ...state.draft,
          tables: state.draft.tables?.map((table) =>
            table.id === action.tableId
              ? {
                  ...table,
                  source:
                    typeof action.source === "function"
                      ? action.source(table.source)
                      : action.source,
                }
              : table,
          ),
        },
      };

    case "saveSuccess": {
      const saved = fromDocument(action.document, action.submitted);

      const edited =
        !!state.draft && JSON.stringify(state.draft) !== JSON.stringify(action.submitted);
      return edited ? { ...saved, draft: state.draft } : saved;
    }
    case "saveConflict":
      return { ...state, conflict: action.message };
    case "dismissConflict":
      return { ...state, conflict: null };
    case "discardForServerVersion":
      return fromDocument(action.document);


    case "resume": {
      if (sameDefinition(action.saved.definition, draftOf(action.document))) return state;

      const typed =
        !!state.draft &&
        JSON.stringify(state.draft) !== state.baseline &&
        sameDefinition(action.saved.definition, JSON.parse(state.baseline ?? "null"));
      return {
        ...fromDocument(action.document),
        draft: typed ? state.draft : (action.saved.definition as DatasetCollectionDraft),

        base: action.saved.base,
      };
    }
    default:
      return state;
  }
}




export const SNAPSHOT_STATUS: Record<CollectionSnapshotRecord["status"], string> = {
  get building() {
    return translate("host:m_969ef41f7e5b");
  },
  get ready() {
    return translate("host:m_4d99c976beb8");
  },
  get failed() {
    return translate("host:m_28384d7afd2e");
  },
  get cancelled() {
    return translate("host:m_a37778f17c5f");
  },

  get staged() {
    return translate("host:m_d0823f4a0a05");
  },

  get preview() {
    return translate("host:m_d2fb66148771");
  },
};

export const SNAPSHOT_TRIGGER: Record<CollectionSnapshotRecord["trigger"], string> = {
  get publish() {
    return translate("common:codeRepo.datasetEditor.triggerDeploy");
  },
  get manual() {
    return translate("host:m_0c68bb38074a");
  },
  get schedule() {
    return translate("host:m_f91c41034a0c");
  },
};

export function tableOriginText(table: SnapshotTable): string {

  if (table.note) return table.note;
  if (table.origin === "reused") return translate("host:m_f951ecf6a791", { v0: table.from_number });
  if (table.origin === "cascade") return translate("host:m_8d5c6cb82ecf");
  if (table.origin === "imported") return translate("host:m_03d0df17a0bd");
  return translate("host:m_d21051dbbe8c");
}

function upstreamIds(entry: DatasetTableEntry): string[] {
  return inputsOf(entry.source).flatMap((i) => (i.table_id ? [i.table_id] : []));
}


function tablesInOrder(tables: DatasetTableEntry[]): DatasetTableEntry[] {
  const byId = new Map(tables.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const result: DatasetTableEntry[] = [];
  const visit = (entry: DatasetTableEntry) => {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    for (const id of upstreamIds(entry)) {
      const upstream = byId.get(id);
      if (upstream) visit(upstream);
    }
    result.push(entry);
  };
  tables.forEach(visit);
  return result;
}

export function defaultRefreshPick(tables: DatasetTableEntry[]): Set<string> {
  return new Set(tables.filter((t) => t.storage_mode === "materialized").map((t) => t.id));
}

export interface RefreshChoice {
  id: string;
  name: string;
  checked: boolean;

  lockedBy: string | null;

  missing: boolean;
}






export function refreshChoices(
  tables: DatasetTableEntry[],
  picked: Set<string>,
  present?: Set<string>,
): RefreshChoice[] {
  const rebuilt = new Map<string, string>();
  return tablesInOrder(tables).flatMap((entry) => {
    const cause = upstreamIds(entry).find((id) => rebuilt.has(id));
    if (entry.storage_mode !== "materialized") {
      if (cause) rebuilt.set(entry.id, rebuilt.get(cause)!);
      return [];
    }
    const missing = !!present && !present.has(entry.id);
    const lockedBy = !picked.has(entry.id) && !missing && cause ? rebuilt.get(cause)! : null;
    const checked = picked.has(entry.id) || missing || lockedBy !== null;
    if (checked) rebuilt.set(entry.id, entry.name);
    return [{ id: entry.id, name: entry.name, checked, lockedBy, missing }];
  });
}

function elapsed(from: string | null | undefined, now: number): string {
  if (!from) return "";
  const seconds = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  const m = Math.floor(seconds / 60);
  return m
    ? translate("host:m_8e97467fb5ee", { v0: m, v1: seconds % 60 })
    : translate("host:m_f44035e7b559", { v0: seconds });
}

export function buildProgressText(job: CollectionBuildJob, now: number): string {
  if (job.status === "queued") return translate("host:m_d6f766f2adf5");

  if (job.follow) return translate("host:m_7e4a7b7c9a77");
  const p = job.progress;
  if (!p?.current_table) return translate("host:m_b53be09930f4");
  const done = (p.done ?? 0) + 1;
  const took = elapsed(p.current_started_at, now);
  return took
    ? translate("host:m_e2a46d6a7b78", { v0: done, v1: p.total, v2: p.current_table, v3: took })
    : translate("host:m_83b94dc882ef", { v0: done, v1: p.total, v2: p.current_table });
}

function typeLabel(column: DatasetColumn): string {
  return column.type === "decimal" ? `decimal(${column.precision},${column.scale})` : column.type;
}

export function columnDiff(before: DatasetColumn[], after: DatasetColumn[]) {
  const old = new Map(before.map((c) => [c.column, c]));
  const next = new Map(after.map((c) => [c.column, c]));
  return {
    added: after.filter((c) => !old.has(c.column)).map((c) => c.column),
    removed: before.filter((c) => !next.has(c.column)).map((c) => c.column),
    changed: after
      .filter((c) => old.has(c.column) && typeLabel(old.get(c.column)!) !== typeLabel(c))
      .map((c) => ({ column: c.column, from: typeLabel(old.get(c.column)!), to: typeLabel(c) })),
  };
}





export function upgradableBindings(
  bindings: Record<string, CubeBinding | null | undefined>,
  candidates: CollectionTableCandidate[],
): number {
  const latest = new Map<string, CollectionTableCandidate>();
  for (const c of candidates) {
    const key = `${c.collection_id}\u0000${c.table_id}`;
    const best = latest.get(key);
    if (!best || c.definition_revision > best.definition_revision) latest.set(key, c);
  }
  return Object.values(bindings).filter((b) => {
    if (!b?.collection_id) return false;
    const c = latest.get(`${b.collection_id}\u0000${b.table_id}`);
    return !!c && c.available && c.definition_revision > (b.definition_revision ?? 0);
  }).length;
}













export const resumeReady = (read: { data: unknown; ref: string | null; failed: boolean }) =>
  (read.data !== undefined && read.ref === null) || read.failed;

export function datasetSaveState(args: {
  dirty: boolean;
  stashing: boolean;
  stashSaved: boolean;
  inDraft: boolean;

  live: boolean;
}): { unsaved: boolean; applicable: boolean } {
  const stashed = args.stashing && args.stashSaved;
  return {
    unsaved: args.dirty && !stashed,
    applicable: args.dirty || (stashed && !args.live) || args.inDraft,
  };
}
