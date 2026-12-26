import { ApplyCancelled } from "./apply-flow";
import { baseOf, fetchResource, type CodeResourceKind } from "./code-change";
import { deleteStash, getStash, putStash } from "./code-stash";
import type { CodeApplyItem, CodeApplyRecord, CodeResourceDocument } from "./contracts.gen";







export type ApplyAsk = {
  spaceId: string;
  name: string;
  item: CodeApplyItem;

  request?: boolean;

  withReports?: CodeApplyItem[];
};
type Pending = ApplyAsk & { resolve: (record: CodeApplyRecord | null) => void };

let current: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function subscribeApplyAsk(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const currentApplyAsk = (): ApplyAsk | null => current;


export function settleApplyAsk(record: CodeApplyRecord | null): void {
  const pending = current;
  current = null;
  emit();
  pending?.resolve(record);
}

export function askApply(ask: ApplyAsk): Promise<CodeApplyRecord | null> {
  if (listeners.size === 0) return Promise.resolve(null);
  const stale = current;
  return new Promise((resolve) => {
    current = { ...ask, resolve };
    stale?.resolve(null);
    emit();
  });
}






export async function applyChange(args: {
  spaceId: string;
  kind: CodeResourceKind;
  code: string;
  name: string;
  review: boolean;

  edit?: (definition: Record<string, unknown>) => Record<string, unknown>;
  legacy?: () => Promise<Record<string, unknown> | null>;

  withReports?: CodeApplyItem[];
}): Promise<CodeApplyRecord | null> {
  const { spaceId, kind, code, name, review, edit, withReports } = args;
  const live: CodeResourceDocument | null = await fetchResource(spaceId, null, kind, code);
  if (!live) {
    const mine = await getStash(spaceId, kind, code).catch(() => null);
    if (mine && Object.keys(mine.base ?? {}).length === 0) {
      if (!edit) await deleteStash(spaceId, kind, code);
      else
        await putStash(spaceId, kind, code, {
          definition: edit(mine.definition as Record<string, unknown>),
          base: {},
          expected_revision: mine.revision,
        });
      return null;
    }
  }
  const definition =
    (live?.definition as Record<string, unknown> | null | undefined) ??
    (live ? null : ((await args.legacy?.()) ?? null));
  if (!definition && (edit || live)) throw new Error(name);
  const item: CodeApplyItem = edit
    ? {
        kind,
        code,
        op: "save",
        definition: edit(definition!),
        base: baseOf(live),
        ...(live ? {} : { directory: code }),
      }
    : { kind, code, op: "delete", base: baseOf(live) };
  const record = await askApply({ spaceId, name, item, request: review, withReports });
  if (!record) throw new ApplyCancelled();
  return record;
}
