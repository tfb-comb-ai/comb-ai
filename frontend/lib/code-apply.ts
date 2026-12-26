










import { api, ApiError } from "./api";
import { codeApi } from "./code-repo";
import type {
  CodeApplyCheck,
  CodeApplyItem,
  CodeApplyRecord,
  CodeDraft,
  CodeRepoSummary,
  CodeRevertResult,
} from "./contracts.gen";

export const APPLY_KINDS = ["chart", "dashboard", "dataapp", "graphic", "perspective"] as const;
export type ApplyKind = (typeof APPLY_KINDS)[number];
export const isApplyKind = (kind: string): kind is ApplyKind =>
  (APPLY_KINDS as readonly string[]).includes(kind);

export type ApplyState = {

  ready: boolean;

  modelReady: boolean;

  review: boolean;

  alwaysConfirm: boolean;

  reason: string | null;

  inDraft: Set<string>;

  draftModels: Set<string>;
};

export const NO_APPLY: ApplyState = {
  ready: false,
  modelReady: false,
  review: false,
  alwaysConfirm: false,
  reason: null,
  inDraft: new Set(),
  draftModels: new Set(),
};

export function applyStateOf(
  repo:
    | (Pick<CodeRepoSummary, "apply_ready" | "apply_blocked_reason" | "model_apply_ready"> & {
        protection?: CodeRepoSummary["protection"];
        review_required?: boolean;
      })
    | null
    | undefined,
  draft: Pick<CodeDraft, "items"> | null | undefined,
): ApplyState {
  const items = draft?.items ?? [];
  return {
    ready: !!repo?.apply_ready,
    modelReady: !!repo?.model_apply_ready,
    review: !!repo?.review_required,
    alwaysConfirm: !!repo?.protection?.always_confirm_reports,
    reason: repo?.apply_blocked_reason ?? null,
    inDraft: new Set(items.map((i) => `${i.kind}:${i.code}`)),
    draftModels: new Set(items.filter((i) => i.kind === "model").map((i) => i.code)),
  };
}





export function readRef(
  state: ApplyState,
  draftId: string | null,
  kind: string,
  code: string | null,
): string | null {
  if (!draftId || !code) return draftId;

  const direct = isStashKind(kind)
    ? state.modelReady || state.review
    : (state.ready || state.review) && isApplyKind(kind);
  if (!direct) return draftId;
  return state.inDraft.has(`${kind}:${code}`) ? draftId : null;
}


export const STASH_KINDS = ["model", "dataset", "workflow", "table"] as const;
export type StashKind = (typeof STASH_KINDS)[number];
export const isStashKind = (kind: string): kind is StashKind =>
  (STASH_KINDS as readonly string[]).includes(kind);





export function stashSaveMode(state: ApplyState, kind: StashKind, code: string): "draft" | "stash" {
  if (!(state.modelReady || state.review) || state.inDraft.has(`${kind}:${code}`)) return "draft";
  return "stash";
}

export const modelSaveMode = (state: ApplyState, code: string) =>
  stashSaveMode(state, "model", code);


export const datasetSaveMode = (state: ApplyState, code: string) =>
  stashSaveMode(state, "dataset", code);

export type SaveMode = "draft" | "ask" | "apply" | "request";





export function saveMode(
  state: ApplyState,
  kind: string,
  code: string,
  models: string[],
): SaveMode {
  if (!isApplyKind(kind) || state.inDraft.has(`${kind}:${code}`)) return "draft";
  if (state.review) return "request";
  if (!state.ready) return "draft";
  if (models.some((m) => state.draftModels.has(m))) return "ask";
  return "apply";
}


export const modelCode = (id: string) => id.replace(/__[0-9a-f]{8}$/, "");

type Bound = { binding?: { model?: { id?: string } | null } | null } | null | undefined;






export function reportModels(kind: string, definition: unknown): string[] {
  const doc = definition as (Bound & { config?: { charts?: Record<string, Bound> } }) | null;
  if (!doc || kind === "dataapp") return [];
  if (kind !== "dashboard") {
    const id = doc.binding?.model?.id;
    return id ? [modelCode(id)] : [];
  }
  const ids = Object.values(doc.config?.charts ?? {})
    .map((chart) => chart?.binding?.model?.id)
    .filter((id): id is string => !!id);
  return [...new Set(ids.map(modelCode))];
}


export const confirmKey = (tenant: string, space: string, user: string) =>
  `shuzi.apply.confirm.v1:${tenant}:${space}:${user}:dashboards`;





export const needsDashboardConfirm = (count: number, acknowledged: number | null, always = false) =>
  count > 0 && (always || acknowledged === null || count > acknowledged);

export function readAcknowledged(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeAcknowledged(key: string, count: number): void {
  try {
    localStorage.setItem(key, String(count));
  } catch {

  }
}

export type ApplyErrorCode =
  | "DRAFT_HAS_CHANGES"
  | "MODEL_DEPLOYING"
  | "APPLY_BUSY"
  | "APPLY_NOT_AVAILABLE"
  | "EDIT_CONFLICT"
  | "APPLY_IN_FLIGHT"
  | "CHECK_STALE"
  | "APPLY_BLOCKED";


export function applyErrorOf(
  error: unknown,
): { code: ApplyErrorCode; message: string; params: Record<string, unknown> } | null {
  if (!(error instanceof ApiError)) return null;
  const known: ApplyErrorCode[] = [
    "DRAFT_HAS_CHANGES",
    "MODEL_DEPLOYING",
    "APPLY_BUSY",
    "APPLY_NOT_AVAILABLE",
    "EDIT_CONFLICT",
    "APPLY_IN_FLIGHT",
    "CHECK_STALE",
    "APPLY_BLOCKED",
  ];
  const code = error.code as ApplyErrorCode;
  if (!known.includes(code)) return null;
  return { code, message: error.message, params: (error.params ?? {}) as Record<string, unknown> };
}


export const newApplyKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `k-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function applyReports(
  spaceId: string,
  items: CodeApplyItem[],
  options: { key: string; note?: string; discardDraft?: boolean },
): Promise<CodeApplyRecord> {
  return api.post<CodeApplyRecord>(codeApi(spaceId, "/apply"), {
    idempotency_key: options.key,
    note: options.note ?? "",
    items,
    discard_draft: !!options.discardDraft,
  });
}

export function revertApply(spaceId: string, applyId: string): Promise<CodeRevertResult> {
  return api.post<CodeRevertResult>(
    codeApi(spaceId, `/applies/${encodeURIComponent(applyId)}/revert`),
    { discard_draft: false },
  );
}

export function discardFromDraft(spaceId: string, kind: string, code: string): Promise<unknown> {
  return api.post(codeApi(spaceId, "/draft/discard"), {
    resources: [{ kind, code, op: "save" }],
  });
}




export function checkApply(
  spaceId: string,
  item: CodeApplyItem,
  followers: CodeApplyItem[] = [],
  withReports: CodeApplyItem[] = [],
  withDatasets: string[] = [],
): Promise<CodeApplyCheck> {
  return api.post<CodeApplyCheck>(codeApi(spaceId, "/apply/check"), {
    items: [item],
    ...(followers.length ? { followers } : {}),
    ...(withReports.length ? { with_reports: withReports } : {}),
    ...(withDatasets.length ? { with_datasets: withDatasets } : {}),
  });
}

export function applyModel(
  spaceId: string,
  item: CodeApplyItem,
  options: {
    key: string;
    checkId: string;
    confirmRecreated?: boolean;
    note?: string;
    discardDraft?: boolean;

    headers?: Record<string, string>;

    followers?: CodeApplyItem[];

    request?: boolean;

    withReports?: CodeApplyItem[];

    withDatasets?: string[];
  },
): Promise<CodeApplyRecord> {
  return api.request<CodeApplyRecord>(
    codeApi(spaceId, options.request ? "/apply/request" : "/apply"),
    {
      method: "POST",
      body: {
        idempotency_key: options.key,
        note: options.note ?? "",
        items: [item],
        check_id: options.checkId,
        confirm_recreated: !!options.confirmRecreated,
        discard_draft: !!options.discardDraft,
        ...(options.followers?.length ? { followers: options.followers } : {}),
        ...(options.withReports?.length ? { with_reports: options.withReports } : {}),
        ...(options.withDatasets?.length ? { with_datasets: options.withDatasets } : {}),
      },
      ...(options.headers ? { headers: options.headers } : {}),
    },
  );
}

export function getApply(spaceId: string, id: string, signal?: AbortSignal) {
  return api.get<CodeApplyRecord>(codeApi(spaceId, `/applies/${encodeURIComponent(id)}`), signal);
}


export const applyInFlight = (record: Pick<CodeApplyRecord, "state">) =>
  record.state === "queued" || record.state === "building" || record.state === "checked";





export function applyGate(
  check: Pick<CodeApplyCheck, "blockers"> | null,
  confirmed: boolean,

  request = false,
): { canApply: boolean; needsConfirm: boolean } {
  if (!check) return { canApply: false, needsConfirm: false };
  const hard = check.blockers.filter(
    (b) => b.kind !== "recreated" && !(request && b.kind === "needs_admin"),
  );
  const needsConfirm = check.blockers.some((b) => b.kind === "recreated");
  return { canApply: hard.length === 0 && (!needsConfirm || confirmed), needsConfirm };
}


export const onlyNeedsAdmin = (check: Pick<CodeApplyCheck, "blockers"> | null): boolean =>
  !!check &&
  check.blockers.some((b) => b.kind === "needs_admin") &&
  check.blockers.every((b) => b.kind === "needs_admin" || b.kind === "recreated");



export const applyRequestsPath = (spaceId: string) => codeApi(spaceId, "/apply/requests");

export function listApplyRequests(spaceId: string, signal?: AbortSignal) {
  return api.get<CodeApplyRecord[]>(applyRequestsPath(spaceId), signal);
}

export function approveApply(
  spaceId: string,
  id: string,
  body: { check_id?: string; comment?: string },
) {
  return api.post<CodeApplyRecord>(
    codeApi(spaceId, `/applies/${encodeURIComponent(id)}/approve`),
    body,
  );
}

export function returnApply(spaceId: string, id: string, comment: string) {
  return api.post<CodeApplyRecord>(codeApi(spaceId, `/applies/${encodeURIComponent(id)}/return`), {
    comment,
  });
}

export function withdrawApply(spaceId: string, id: string) {
  return api.post<CodeApplyRecord>(
    codeApi(spaceId, `/applies/${encodeURIComponent(id)}/withdraw`),
    {},
  );
}





export function requestFor(
  records: readonly CodeApplyRecord[],
  me: string,
  kind: string,
  code: string,
  since?: string | null,
): CodeApplyRecord | null {
  const mine = records.filter(
    (r) => r.created_by === me && r.resources.some((x) => x.kind === kind && x.code === code),
  );
  const pending = mine.find((r) => r.state === "pending_review");
  if (pending) return pending;
  const returned = mine
    .filter((r) => r.state === "returned" && (!since || (r.finished_at ?? "") > since))
    .sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? ""));
  return returned[0] ?? null;
}
