


















import { announcePublished, settlePortalPublish } from "@/lib/portal-publish";
import { ApiError, api } from "../api";
import { isApplyKind, newApplyKey, type ApplyState } from "../code-apply";
import { baseOf, draftPath, fetchResource, resourcePath } from "../code-change";
import { codeApi } from "../code-repo";
import type {
  CodeApplyItem,
  CodeApplyRecord,
  CodeDraft,
  CodeFile,
  CodeResourceDocument,
  CodeRevertResult,
} from "../contracts.gen";
import { isEditConflict } from "../save-conflict";
import { applyOps, applyOpsWithUndo, sameJson, type EditOp } from "./edit-ops";
import type { Compiled, PendingCharts } from "./compile-source";
import { warningText } from "./compile-source";
import type { ReceiptItem } from "./receipt";


type Resource = {
  kind: "model" | "dataset" | "chart" | "dashboard" | "dataapp" | "doc";
  code: string;
};


export type EditChange = Resource & {

  base: Record<string, string>;
  ops: EditOp[];
};


export type CreateChange = Resource & {
  create: Record<string, unknown>;
  name?: string;
  directory?: string;
};





export type SourceChange = Resource & {
  name?: string;
  description?: string;
  chart_id?: string;
  artifact_id?: string;
  tiles?: { chart: string }[];
  base?: Record<string, string>;
};
export type ProposedEdit = EditChange | CreateChange | SourceChange;

export const isCreate = (edit: ProposedEdit): edit is CreateChange => "create" in edit;
export const isEdit = (edit: ProposedEdit): edit is EditChange => "ops" in edit;
export const isSource = (edit: ProposedEdit): edit is SourceChange =>
  !("create" in edit) && !("ops" in edit);


export type SourceCompiler = (item: SourceChange, pending?: PendingCharts) => Promise<Compiled>;


export const makesNew = (edit: ProposedEdit): boolean =>
  isCreate(edit) || (isSource(edit) && (edit.kind === "chart" || !edit.base));


export const refOf = (edit: ProposedEdit): Pick<ReceiptItem, "kind" | "code" | "created"> => ({
  kind: edit.kind,
  code: edit.code,
  ...(makesNew(edit) ? { created: true as const } : {}),
});






export type UndoEntry =
  | { ops: EditOp[]; files: Record<string, string> }
  | { created: true; files: Record<string, string> }

  | { applyId: string; created?: true; files: Record<string, string> };

export type UndoMap = Record<string, UndoEntry>;

export type ApplyOutcome = { draftId: string | null; items: ReceiptItem[]; undo: UndoMap };









export type LiveMode = "sync" | "async" | null;
export function liveMode(state: ApplyState, edits: ProposedEdit[]): LiveMode {
  const inDraft = (e: ProposedEdit) => state.inDraft.has(`${e.kind}:${e.code}`);
  if (
    state.ready &&
    state.draftModels.size === 0 &&
    edits.length > 0 &&

    edits.every((e) => (isApplyKind(e.kind) || e.kind === "doc") && !inDraft(e))
  ) {
    return "sync";
  }
  const [only] = edits;
  if (
    edits.length === 1 &&
    (state.modelReady || state.review) &&
    (only.kind === "model" || only.kind === "dataset") &&
    !isSource(only) &&
    !inDraft(only)
  ) {
    return "async";
  }


  const models = edits.filter((e) => e.kind === "model");
  if (
    (state.modelReady || state.review) &&
    models.length === 1 &&
    !isSource(models[0]) &&
    edits.every((e) => e.kind === "model" || isApplyKind(e.kind)) &&
    edits.every((e) => !inDraft(e))
  ) {
    return "async";
  }
  return null;
}





export async function prepareAsync(
  spaceId: string,
  edit: EditChange | CreateChange,
): Promise<{ apply: CodeApplyItem } | { item: ReceiptItem }> {
  const make = (status: ReceiptItem["status"], message?: string) => ({
    item: { ...refOf(edit), status, ...(message ? { message } : {}) } as ReceiptItem,
  });
  const current = await readOne(spaceId, null, edit.kind, edit.code);
  if (isCreate(edit)) {
    if (current) {
      return make(
        "conflict",
        "这个编码已经有了，没有写入：换一个编码重新提议，或改用修改（先重新读取）",
      );
    }
    return {
      apply: {
        kind: edit.kind,
        code: edit.code,
        op: "save",
        definition: edit.create,
        base: {},
        directory: edit.directory || edit.code,
        ...(edit.name ? { name: edit.name } : {}),
      } as CodeApplyItem,
    };
  }
  if (!current) return make("failed", "这份资源不存在（可能已被删除或改了编码）");
  const applied = applyOps(current.definition, edit.ops);
  if (applied.ok && sameJson(applied.value, current.definition)) return make("already");
  if (!sameJson(baseOf(current), edit.base)) {
    return make("conflict", "你（或别人）在助手读完之后改过这份资源，没有写入：请重新读取再提议");
  }
  if (!applied.ok) return make("invalid", applied.error);
  return {
    apply: {
      kind: edit.kind,
      code: edit.code,
      op: "save",
      definition: applied.value as Record<string, unknown>,
      base: current.files,
    } as CodeApplyItem,
  };
}


type Target = string | null;

const MAX_ERRORS = 5;
const WRITABLE = new Set(["model", "dataset", "chart", "dashboard", "dataapp", "doc"]);


export const LIVE_NOTE = "已直接应用，已上线（不在草稿里）";
export const QUEUED_NOTE =
  "检查通过、已排队上线（不在草稿里）：要构建 / 编译，几分钟后生效，进度在活动记录里";

export const REQUESTED_NOTE =
  "已提交审批（不在草稿里）：等空间的审批人批准后才生效，进度在活动记录里";
export const isLiveItem = (item: Pick<ReceiptItem, "status" | "message">) =>
  item.status === "applied" &&
  !!item.message &&
  (item.message.startsWith(LIVE_NOTE) ||
    item.message.startsWith(QUEUED_NOTE) ||
    item.message.startsWith(REQUESTED_NOTE));

export const appliedNote = (item: Pick<ReceiptItem, "message">) =>
  (item.message ?? "")
    .replace(LIVE_NOTE, "")
    .replace(QUEUED_NOTE, "")
    .replace(REQUESTED_NOTE, "")
    .replace(/^；/, "");

const reason = (error: unknown) =>
  error instanceof ApiError || error instanceof Error ? error.message : String(error);

function summarize(item: ReceiptItem, saved: Stored): ReceiptItem {
  const issues = saved.issues ?? [];
  const errors = issues.filter((i) => i.severity === "error");
  return {
    ...item,
    ...(errors.length
      ? { errors: errors.slice(0, MAX_ERRORS).map((i) => ({ path: i.path, message: i.message })) }
      : {}),
    warnings: issues.filter((i) => i.severity === "warning").length,
  };
}


export const viaAssistant = (sessionId: string) => ({
  "X-Shuzi-Via": "assistant",
  "X-Shuzi-Assistant-Session": sessionId,
});


export type Stored = Pick<CodeResourceDocument, "definition" | "files"> & {
  issues?: CodeResourceDocument["issues"];
};


export async function readOne(
  spaceId: string,
  change: string | null,
  kind: Resource["kind"],
  code: string,
  signal?: AbortSignal,
): Promise<Stored | null> {
  if (kind !== "doc") return fetchResource(spaceId, change, kind, code, signal);
  try {
    const file = await api.get<CodeFile>(codeApi(spaceId, "/file", { path: code, change }), signal);
    return { definition: { text: file.content }, files: { [code]: file.blob } };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

type Written = Stored & { applyId?: string };

async function writeOne(args: {
  spaceId: string;
  sessionId: string;
  draftId: Target;
  kind: Resource["kind"];
  code: string;
  definition: unknown;
  base: Record<string, string>;
  extra?: Record<string, unknown>;
}): Promise<Written> {
  const { spaceId, sessionId, draftId, kind, code, definition, base, extra } = args;
  if (draftId === null) {

    const record = await api.request<CodeApplyRecord>(codeApi(spaceId, "/apply"), {
      method: "POST",
      body: {
        idempotency_key: newApplyKey(),
        note: "",
        items: [{ kind, code, op: "save", definition, base, ...extra }],
        discard_draft: false,
      },
      headers: viaAssistant(sessionId),
    });
    if (record.state === "failed") throw new Error(record.error || "应用失败");
    const saved = await readOne(spaceId, null, kind, code);
    if (!saved) throw new Error("应用之后读不到这份报表");
    return { ...saved, applyId: record.id };
  }
  if (kind === "doc") {
    const text = (definition as { text?: unknown } | null)?.text;
    const file = await api.request<CodeFile>(
      codeApi(spaceId, `/changes/${encodeURIComponent(draftId)}/files`),
      {
        method: "PUT",
        body: { path: code, content: String(text ?? ""), expected_blob: base[code] ?? null },
        headers: viaAssistant(sessionId),
      },
    );
    return { definition: { text: file.content }, files: { [code]: file.blob }, issues: [] };
  }
  return api.request<CodeResourceDocument>(resourcePath(spaceId, draftId, kind, code), {
    method: "PUT",
    body: { definition, base, ...extra },
    headers: viaAssistant(sessionId),
  });
}

async function deleteOne(
  spaceId: string,
  sessionId: string,
  draftId: string,
  kind: Resource["kind"],
  code: string,
  base: Record<string, string>,
): Promise<void> {
  const path =
    kind === "doc"
      ? codeApi(spaceId, `/changes/${encodeURIComponent(draftId)}/files`, {
          path: code,
          expected_blob: base[code],
        })
      : resourcePath(spaceId, draftId, kind, code);
  await api.request<void>(path, {
    method: "DELETE",
    ...(kind === "doc" ? {} : { body: { base } }),
    headers: viaAssistant(sessionId),
  });
}

async function createOne(
  spaceId: string,
  sessionId: string,
  draftId: Target,
  edit: CreateChange,
): Promise<{ item: ReceiptItem; undo?: UndoEntry }> {
  const { kind, code } = edit;
  const make = (status: ReceiptItem["status"], message?: string): ReceiptItem => ({
    ...refOf(edit),
    status,
    ...(message ? { message } : {}),
  });
  try {
    if (await readOne(spaceId, draftId, kind, code)) {
      return {
        item: make(
          "conflict",
          "这个编码已经有了，没有写入：换一个编码重新提议，或改用修改（先重新读取）",
        ),
      };
    }
    const saved = await writeOne({
      spaceId,
      sessionId,
      draftId,
      kind,
      code,
      definition: edit.create,
      base: {},

      extra: {
        ...(edit.name ? { name: edit.name } : {}),
        ...(edit.directory ? { directory: edit.directory } : {}),
      },
    });
    return {
      item: summarize(make("applied", saved.applyId ? LIVE_NOTE : undefined), saved),
      undo: saved.applyId
        ? { applyId: saved.applyId, created: true, files: saved.files }
        : { created: true, files: saved.files },
    };
  } catch (error) {

    if (isEditConflict(error)) {
      return {
        item: make("conflict", "写入的瞬间这个编码被别处建了，没有写入：换一个编码重新提议"),
      };
    }
    return { item: make("failed", reason(error)) };
  }
}

async function applyOne(
  spaceId: string,
  sessionId: string,
  draftId: Target,
  edit: EditChange,
): Promise<{ item: ReceiptItem; undo?: UndoEntry }> {
  const { kind, code } = edit;
  const make = (status: ReceiptItem["status"], message?: string): ReceiptItem => ({
    kind,
    code,
    status,
    ...(message ? { message } : {}),
  });
  const only = (item: ReceiptItem) => ({ item });
  let current: Stored | null;
  try {
    current = await readOne(spaceId, draftId, kind, code);
  } catch (error) {
    return only(make("failed", reason(error)));
  }
  if (!current) return only(make("failed", "这份资源不存在（可能已被删除或改了编码）"));

  const applied = applyOpsWithUndo(current.definition, edit.ops);

  if (applied.ok && sameJson(applied.value, current.definition)) return only(make("already"));


  if (!sameJson(baseOf(current), edit.base)) {
    return only(
      make("conflict", "你（或别人）在助手读完之后改过这份资源，没有写入：请重新读取再提议"),
    );
  }
  if (!applied.ok) return only(make("invalid", applied.error));

  try {
    const saved = await writeOne({
      spaceId,
      sessionId,
      draftId,
      kind,
      code,
      definition: applied.value,
      base: baseOf(current),
    });
    return {
      item: summarize(make("applied", saved.applyId ? LIVE_NOTE : undefined), saved),
      undo: saved.applyId
        ? { applyId: saved.applyId, files: saved.files }
        : { ops: applied.undo, files: saved.files },
    };
  } catch (error) {
    if (isEditConflict(error)) {
      return only(make("conflict", "写入的瞬间这份资源被改过了，没有写入：请重新读取再提议"));
    }
    return only(make("failed", reason(error)));
  }
}






export async function undoApplied(args: {
  spaceId: string;
  sessionId: string;
  kind: ProposedEdit["kind"];
  code: string;
  entry: UndoEntry;
}): Promise<ReceiptItem> {
  const { spaceId, sessionId, kind, code, entry } = args;
  const make = (status: ReceiptItem["status"], message?: string): ReceiptItem => ({
    kind,
    code,
    ...("created" in entry ? { created: true as const } : {}),
    status,
    ...(message ? { message } : {}),
  });
  try {
    if ("applyId" in entry) {
      const result = await api.request<CodeRevertResult>(
        codeApi(spaceId, `/applies/${encodeURIComponent(entry.applyId)}/revert`),
        { method: "POST", body: { discard_draft: false }, headers: viaAssistant(sessionId) },
      );
      if (result.record.state === "failed") return make("failed", result.record.error);
      if (result.skipped.length) {
        return make("conflict", "写入之后这份报表又被改过，不能撤回（不会覆盖之后的修改）");
      }
      return make("undone");
    }
    const draft = await api.get<CodeDraft | null>(draftPath(spaceId));
    if (!draft) return make("failed", "你的草稿已经不在了（放弃或发布过），不能撤回");
    const current = await readOne(spaceId, draft.id, kind, code);
    if (!current) return make("failed", "这份资源已经不存在，不能撤回");
    const base = baseOf(current);
    if (!sameJson(base, entry.files)) {
      return make("conflict", "写入之后这份资源又被改过，不能撤回（不会覆盖之后的修改）");
    }
    if ("created" in entry) {
      await deleteOne(spaceId, sessionId, draft.id, kind, code, base);
      return make("undone");
    }
    const reverted = applyOps(current.definition, entry.ops);
    if (!reverted.ok) return make("failed", reverted.error);
    await writeOne({
      spaceId,
      sessionId,
      draftId: draft.id,
      kind,
      code,
      definition: reverted.value,
      base,
    });
    return make("undone");
  } catch (error) {
    if (isEditConflict(error)) return make("conflict", "撤回的瞬间这份资源被改过了，不能撤回");
    return make("failed", reason(error));
  }
}

export async function applyProposal(args: {
  spaceId: string;
  sessionId: string;
  edits: ProposedEdit[];

  compile?: SourceCompiler;

  live?: boolean;
}): Promise<ApplyOutcome> {
  const { spaceId, sessionId, edits, compile, live = false } = args;
  const bad = edits.filter((e) => !WRITABLE.has(e.kind));
  if (bad.length) {

    return {
      draftId: null,
      items: edits.map((e) =>
        WRITABLE.has(e.kind)
          ? { ...refOf(e), status: "skipped" }
          : {
              ...refOf(e),
              status: "failed",
              message: "助手只能改语义模型、数据集、图表、看板、数据应用和项目说明（AGENTS.md）",
            },
      ),
      undo: {},
    };
  }
  let draft: Pick<CodeDraft, "id"> | null = null;
  try {
    if (!live) draft = await api.post<CodeDraft>(draftPath(spaceId));
  } catch (error) {
    const message = `没能取到你的草稿：${reason(error)}`;
    return {
      draftId: null,
      items: edits.map((e) => ({ ...refOf(e), status: "failed", message })),
      undo: {},
    };
  }
  const items: ReceiptItem[] = [];
  const undo: UndoMap = {};
  let stopped = false;
  for (const edit of edits) {
    if (stopped) {
      items.push({ ...refOf(edit), status: "skipped" });
      continue;
    }
    let change: EditChange | CreateChange;
    let warnings: Compiled["warnings"] = [];
    if (isSource(edit)) {
      try {
        if (!compile) throw new Error("这里没法编译来源项（图表 / 看板 / 数据应用）");
        const compiled = await compile(edit);
        change = compiled.change;
        warnings = compiled.warnings;
      } catch (error) {
        items.push({ ...refOf(edit), status: "failed", message: reason(error) });
        stopped = true;
        continue;
      }
    } else {
      change = edit;
    }
    const target = draft?.id ?? null;
    const result = isCreate(change)
      ? await createOne(spaceId, sessionId, target, change)
      : await applyOne(spaceId, sessionId, target, change);

    if (result.item.status === "applied" && warnings.length) {
      result.item.message = [result.item.message, ...warnings.map(warningText)]
        .filter(Boolean)
        .join("；");
    }
    items.push(result.item);
    if (result.undo) undo[`${edit.kind}/${edit.code}`] = result.undo;
    stopped = result.item.status !== "applied" && result.item.status !== "already";
  }

  void settlePortalPublish(spaceId, items, live).then(announcePublished);
  return { draftId: draft?.id ?? null, items, undo };
}
