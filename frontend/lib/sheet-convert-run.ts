













import { ApiError, api } from "./api";
import {
  applyGate,
  applyInFlight,
  applyModel,
  checkApply,
  getApply,
  newApplyKey,
} from "./code-apply";
import { baseOf, fetchResource } from "./code-change";
import type {
  CodeApplyCheck,
  CodeApplyItem,
  CodeApplyRecord,
  DatasetColumn,
  DatasetSpec,
  UploadCommit,
  UploadJob,
} from "./contracts.gen";
import { releaseCode } from "./new-code";
import { headerOf, type ConvertStage, type ConvertTable } from "./sheet-convert";

export type ConvertDeps = {

  review: boolean;
  check(item: CodeApplyItem): Promise<CodeApplyCheck>;
  apply(
    item: CodeApplyItem,
    options: { checkId: string; request: boolean },
  ): Promise<CodeApplyRecord>;
  getApply(id: string, signal?: AbortSignal): Promise<CodeApplyRecord>;

  findTable(code: string, signal?: AbortSignal): Promise<DatasetSpec | null>;

  readTable(
    code: string,
    signal?: AbortSignal,
  ): Promise<{ definition: DatasetSpec; base: Record<string, string> } | null>;

  upload(payload: UploadCommit, signal?: AbortSignal): Promise<UploadJob>;
  getJob(id: string, signal?: AbortSignal): Promise<UploadJob>;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  signal?: AbortSignal;
};


export type TableTask = ConvertTable & { columns?: DatasetColumn[] };

export type OnStage = (stage: ConvertStage, patch: Partial<ConvertTable>) => void;

const APPLY_POLL_MS = 2000;
const JOB_POLL_MS = 1000;

const JOB_RUNNING = ["queued", "running"];


export function newTableItem(
  table: Pick<ConvertTable, "code" | "name">,
  columns: DatasetColumn[],
): CodeApplyItem {
  return {
    kind: "table",
    code: table.code,
    op: "save",
    definition: {
      id: table.code,
      name: table.name || table.code,
      table: "",
      primary_key: [],
      columns,
      uploads: true,
    },
    base: {},
    directory: table.code,
  };
}





export function importPayload(table: DatasetSpec, sheet: string): UploadCommit {
  return {
    dataset_id: table.id,
    name: table.name || table.id,
    table: table.table ?? "",
    sheet,
    primary_key: table.primary_key ?? [],
    columns: (table.columns ?? []).map((c) => ({ ...c, label: headerOf(c) })),
    mode: "full",
    existing: true,
  };
}


export function setColumnType(column: DatasetColumn, type: DatasetColumn["type"]): DatasetColumn {
  if (column.type === type) return column;
  const decimal = type === "decimal";
  return { ...column, type, precision: decimal ? 38 : null, scale: decimal ? 6 : null };
}

const messageOf = (error: unknown) =>
  error instanceof ApiError || error instanceof Error ? error.message : String(error);


function runner(start: ConvertTable, deps: ConvertDeps, onStage: OnStage) {
  let cur: ConvertTable = { ...start };
  const signal = deps.signal;
  const stopped = () => !!signal?.aborted;
  const set = (stage: ConvertStage, patch: Partial<ConvertTable> = {}) => {
    cur = { ...cur, ...patch, stage };
    if (stage === "done" || patch.failure === "blocked") releaseCode(cur.code);
    onStage(stage, patch);
  };
  const fail = (failure: ConvertTable["failure"], error: string) =>
    set("failed", { failure, error });

  async function create(item: CodeApplyItem): Promise<void> {
    const check = await deps.check(item);
    if (stopped()) return;
    if (!applyGate(check, false, deps.review).canApply) {
      return fail("blocked", check.blockers.map((b) => b.message).join("；"));
    }
    const record = await deps.apply(item, { checkId: check.check_id, request: deps.review });

    if (deps.review) {
      if (record.state === "pending_review") set("requested", { requestId: record.id });
      if (stopped()) return;
      return followRequest(record);
    }
    set("applying", { applyId: record.id });
    if (stopped()) return;
    return followApply(record);
  }

  async function followRequest(record: CodeApplyRecord): Promise<void> {
    if (record.state === "pending_review") {
      if (cur.stage !== "requested" || cur.requestId !== record.id) {
        set("requested", { requestId: record.id });
      }
      return;
    }
    if (record.state === "returned") return fail("returned", record.error || "");
    if (record.state === "withdrawn") return fail("withdrawn", record.error || "");
    if (record.state === "approved" && record.result_id) {
      set("applying", { requestId: record.id, applyId: record.result_id });
      const applied = await deps.getApply(record.result_id, signal);
      if (stopped()) return;
      return followApply(applied);
    }

    if (record.state !== "approved") {
      set("applying", { applyId: record.id });
      return followApply(record);
    }
    return fail("apply", record.error || record.state);
  }

  async function followApply(first: CodeApplyRecord): Promise<void> {
    let record = first;
    while (applyInFlight(record)) {
      await deps.sleep(APPLY_POLL_MS, signal);
      if (stopped()) return;
      record = await deps.getApply(record.id, signal);
      if (stopped()) return;
    }
    if (record.state !== "applied") return fail("apply", record.error || record.state);
    return importData();
  }



  async function importData(): Promise<void> {
    try {
      const table = await deps.findTable(cur.code, signal);
      if (stopped()) return;
      if (!table) return fail("missing", cur.code);
      const job = await deps.upload(importPayload(table, cur.sheet), signal);

      set("importing", { jobId: job.job_id });
      if (stopped()) return;
      return await followJob(job);
    } catch (error) {
      if (!stopped()) fail("import", messageOf(error));
    }
  }

  async function followJob(first: UploadJob): Promise<void> {
    let job = first;
    while (JOB_RUNNING.includes(job.status)) {
      await deps.sleep(JOB_POLL_MS, signal);
      if (stopped()) return;
      job = await deps.getJob(job.job_id, signal);
      if (stopped()) return;
    }
    if (job.status === "success") return set("done", {});
    return fail("import", job.error || job.status);
  }


  async function guard(step: () => Promise<void>): Promise<ConvertTable> {
    if (stopped()) return cur;
    try {
      await step();
    } catch (error) {
      if (!stopped()) fail("error", messageOf(error));
    }
    return cur;
  }

  return { guard, create, followRequest, followApply, importData, followJob, set, fail };
}






export function runTable(
  task: TableTask,
  deps: ConvertDeps,
  onStage: OnStage,
): Promise<ConvertTable> {
  const { columns, ...table } = task;
  const r = runner(table, deps, onStage);
  return r.guard(async () => {
    switch (table.stage) {
      case "created_pending":
        if (table.mode === "overwrite") return r.importData();

        if (table.mode === "retype") return r.fail("interrupted", "");
        if (columns?.length) return r.create(newTableItem(table, columns));


        const built = await deps.findTable(table.code, deps.signal);
        if (deps.signal?.aborted) return;
        return built ? r.importData() : r.fail("interrupted", "");
      case "requested":
        if (!table.requestId) return r.fail("interrupted", "");
        return r.followRequest(await deps.getApply(table.requestId, deps.signal));
      case "applying":
        if (!table.applyId) return r.fail("interrupted", "");
        return r.followApply(await deps.getApply(table.applyId, deps.signal));
      case "importing":
        if (!table.jobId) return r.fail("interrupted", "");
        return r.followJob(await deps.getJob(table.jobId, deps.signal));
      default:
        return;
    }
  });
}





export function retypeTable(
  table: ConvertTable,
  types: Record<string, DatasetColumn["type"]>,
  deps: ConvertDeps,
  onStage: OnStage,
): Promise<ConvertTable> {
  const r = runner(table, deps, onStage);
  return r.guard(async () => {
    r.set("created_pending", {
      mode: "retype",
      applyId: undefined,
      requestId: undefined,
      jobId: undefined,
      failure: undefined,
      error: undefined,
    });
    const online = await deps.readTable(table.code, deps.signal);
    if (deps.signal?.aborted) return;
    if (!online) return r.fail("missing", table.code);
    const definition: DatasetSpec = {
      ...online.definition,
      columns: (online.definition.columns ?? []).map((c) =>
        types[c.column] ? setColumnType(c, types[c.column]) : c,
      ),
    };
    return r.create({
      kind: "table",
      code: table.code,
      op: "save",
      definition: definition as unknown as Record<string, unknown>,
      base: online.base,
    });
  });
}




const codeOfInstance = (id: string) => id.replace(/__[0-9a-f]{8}$/, "");

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}





export function realDeps(options: {
  spaceId: string;
  review: boolean;
  file: () => Promise<Blob>;
  fileName: string;
  signal?: AbortSignal;
}): ConvertDeps {
  const { spaceId, review, fileName, signal } = options;
  let blob: Promise<Blob> | null = null;
  const file = () => {
    blob ??= options.file().catch((error) => {
      blob = null;
      throw error;
    });
    return blob;
  };
  return {
    review,
    signal,
    check: (item) => checkApply(spaceId, item),
    apply: (item, { checkId, request }) =>
      applyModel(spaceId, item, { key: newApplyKey(), checkId, request }),
    getApply: (id, s) => getApply(spaceId, id, s),
    findTable: async (code, s) => {
      const list = await api.get<DatasetSpec[]>("/datasets?uploaded_only=true", s);
      return list.find((d) => d.space_id === spaceId && codeOfInstance(d.id) === code) ?? null;
    },
    readTable: async (code, s) => {
      const document = await fetchResource(spaceId, null, "table", code, s);
      return document
        ? { definition: document.definition as unknown as DatasetSpec, base: baseOf(document) }
        : null;
    },
    upload: async (payload, s) => {
      const form = new FormData();
      form.append("file", await file(), fileName);
      form.append("payload", JSON.stringify(payload));
      return api.post<UploadJob>("/uploads", form, s);
    },
    getJob: (id, s) => api.get<UploadJob>(`/uploads/${encodeURIComponent(id)}`, s),
    sleep,
  };
}
