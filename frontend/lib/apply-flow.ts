



import { toast } from "sonner";

import { translate } from "@/i18n/runtime";

import { api } from "./api";
import {
  applyErrorOf,
  applyReports,
  applyRequestsPath,
  needsDashboardConfirm,
  newApplyKey,
  readAcknowledged,
  requestFor,
  revertApply,
  writeAcknowledged,
} from "./code-apply";
import { codeApi } from "./code-repo";
import { modelApplyText } from "./model-apply-text";
import { confirmDialog } from "./confirm";
import type { CodeApplyItem, CodeApplyRecord } from "./contracts.gen";

export const applyText = {
  applied: () => translate("host:m_8d544e154955"),
  appliedButBusy: () => translate("host:m_4eeeb67d1f06"),

  undo: () => translate("host:m_f1c92be2cb49"),
  undone: () => translate("host:m_3ab2c1044dd2"),
  undoFailed: (v0: string) => translate("host:m_6eac1630c65a", { v0 }),
  undoQueued: () => translate("host:m_3d7330f7a47e"),
  undoneWithSkips: (v0: number) => translate("host:m_a99ce81bf1d7", { v0 }),
  askTitle: () => translate("host:m_2d5992ff8efa"),
  askBody: () => translate("host:m_228e85730f1a"),
  applyNow: () => translate("host:m_0d8877c941b6"),
  withModel: () => translate("host:m_824d6ab1fedd"),
  draftHasChanges: (v0: string) => translate("host:m_5ec3ef7e21cd", { v0 }),
  discardAndApply: () => translate("host:m_074997a89fef"),
  usedOnDashboards: (v0: number) => translate("host:m_3432cd7f857d", { v0 }),
  usedOnDashboardsBody: () => translate("host:m_6eccebdf17b9"),
  apply: () => translate("host:m_63c73c4730f4"),
  cancel: () => translate("host:m_2cd0f3be8738"),
  cancelled: () => translate("host:m_a37778f17c5f"),
  inDraftBanner: () => translate("host:m_080f5f454c2a"),
  backToLive: () => translate("host:m_0ce34b96ad02"),
  seeDiff: () => translate("host:m_909251c0636c"),
  backToLiveDone: () => translate("host:m_1fe90d10c854"),
  confirmTitle: () => translate("host:m_6cb1daf56ca5"),
  confirmBody: () => translate("host:m_b881516a7540"),
};


export class ApplyCancelled extends Error {
  constructor() {
    super(applyText.cancelled());
    this.name = "ApplyCancelled";
  }
}


export function askApplyOrWithModel(): Promise<boolean> {
  return confirmDialog({
    title: applyText.askTitle(),
    description: applyText.askBody(),
    confirmLabel: applyText.applyNow(),
    cancelLabel: applyText.withModel(),
  });
}





export async function confirmDashboards(
  count: number,
  prefKey: string,
  always = false,
): Promise<boolean> {
  if (!needsDashboardConfirm(count, readAcknowledged(prefKey), always)) return false;
  const ok = await confirmDialog({
    title: applyText.usedOnDashboards(count),
    description: applyText.usedOnDashboardsBody(),
    confirmLabel: applyText.apply(),
    cancelLabel: applyText.cancel(),
  });
  if (!ok) throw new ApplyCancelled();
  writeAcknowledged(prefKey, count);
  return true;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));






export async function runApply(
  spaceId: string,
  items: CodeApplyItem[],
  options: {
    note?: string;
    onUndone?: () => void;

    alwaysConfirm?: boolean;

    confirmed?: boolean;

    send?: (body: {
      idempotency_key: string;
      note: string;
      items: CodeApplyItem[];
      discard_draft: boolean;
    }) => Promise<CodeApplyRecord>;
  } = {},
): Promise<CodeApplyRecord> {
  if (options.alwaysConfirm && !options.confirmed) {
    const ok = await confirmDialog({
      title: applyText.confirmTitle(),
      description: applyText.confirmBody(),
      confirmLabel: applyText.apply(),
      cancelLabel: applyText.cancel(),
    });
    if (!ok) throw new ApplyCancelled();
  }
  const key = newApplyKey();
  let discardDraft = false;
  for (let attempt = 0; ; attempt++) {
    try {
      const record = options.send
        ? await options.send({
            idempotency_key: key,
            note: options.note ?? "",
            items,
            discard_draft: discardDraft,
          })
        : await applyReports(spaceId, items, { key, note: options.note, discardDraft });
      if (record.state === "failed") throw new Error(record.error);
      announce(spaceId, record, options.onUndone);
      return record;
    } catch (error) {
      const known = applyErrorOf(error);
      if (known?.code === "DRAFT_HAS_CHANGES" && !discardDraft) {
        const names = ((known.params.resources as { code: string }[] | undefined) ?? [])
          .map((r) => r.code)
          .join("、");
        const ok = await confirmDialog({
          title: applyText.draftHasChanges(names),
          confirmLabel: applyText.discardAndApply(),
          cancelLabel: applyText.cancel(),
          destructive: true,
        });
        if (!ok) throw new ApplyCancelled();
        discardDraft = true;
        continue;
      }
      if (known?.code === "APPLY_BUSY" && attempt < 2) {
        await pause(2000);
        continue;
      }
      throw error;
    }
  }
}

function announce(spaceId: string, record: CodeApplyRecord, onUndone?: () => void) {
  toast.success(record.environment_commit ? applyText.applied() : applyText.appliedButBusy(), {
    id: `apply-${record.id}`,
    action: {
      label: applyText.undo(),
      onClick: () => void undoApply(spaceId, record.id).then((ok) => ok && onUndone?.()),
    },
  });
}





export async function undoApply(spaceId: string, applyId: string): Promise<boolean> {
  try {
    const result = await revertApply(spaceId, applyId);
    if (result.record.state === "failed") throw new Error(result.record.error);

    if (result.record.state === "queued" || result.record.state === "building") {
      toast.success(applyText.undoQueued());
      return true;
    }
    const skipped = result.skipped.length;
    toast.success(skipped ? applyText.undoneWithSkips(skipped) : applyText.undone());
    return true;
  } catch (error) {
    toast.error(applyText.undoFailed(error instanceof Error ? error.message : String(error)));
    return false;
  }
}


export type RequestHttp = {
  get: <T>(path: string) => Promise<T>;
  post: <T>(path: string, body: unknown) => Promise<T>;
};
const defaultHttp: RequestHttp = {
  get: (path) => api.get(path),
  post: (path, body) => api.post(path, body),
};





export async function runRequest(
  spaceId: string,
  items: CodeApplyItem[],
  options: { note?: string; http?: RequestHttp } = {},
): Promise<CodeApplyRecord> {
  const http = options.http ?? defaultHttp;
  const keys = new Set(items.map((item) => `${item.kind}:${item.code}`));
  const waiting = await http
    .get<CodeApplyRecord[]>(applyRequestsPath(spaceId))
    .catch(() => [] as CodeApplyRecord[]);
  for (const record of waiting)
    if (
      record.state === "pending_review" &&
      record.resources.some((r) => keys.has(`${r.kind}:${r.code}`))
    )

      await http
        .post(codeApi(spaceId, `/applies/${encodeURIComponent(record.id)}/withdraw`), {})
        .catch(() => undefined);
  const record = await http.post<CodeApplyRecord>(codeApi(spaceId, "/apply/request"), {
    idempotency_key: newApplyKey(),
    note: options.note ?? "",
    items,
  });
  toast.success(modelApplyText.submitted(), { id: `request-${record.id}` });
  return record;
}





export async function requestedDefinition(
  spaceId: string,
  me: string,
  kind: string,
  code: string,
  http: RequestHttp = defaultHttp,
): Promise<{ definition: Record<string, unknown>; name?: string; state: string } | null> {
  const records = await http
    .get<CodeApplyRecord[]>(applyRequestsPath(spaceId))
    .catch(() => [] as CodeApplyRecord[]);
  const record = requestFor(records, me, kind, code);
  const body = record?.request as { items?: CodeApplyItem[] } | null | undefined;
  const item = body?.items?.find((i) => i.kind === kind && i.code === code && i.op === "save");
  if (!record || !item?.definition) return null;
  return {
    definition: item.definition as Record<string, unknown>,
    name: item.name ?? undefined,
    state: record.state,
  };
}
