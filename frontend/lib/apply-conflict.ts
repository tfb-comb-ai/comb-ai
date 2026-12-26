





import { api } from "./api";
import { activityPath } from "./activity";
import { applyErrorOf } from "./code-apply";
import { fetchResource, type CodeResourceKind } from "./code-change";
import type { CodeActivityItem, CodeApplyItem, CodeResourceDocument } from "./contracts.gen";

export type ApplyConflict = {

  live: CodeResourceDocument | null;

  by: string;
  at: string;
};

export const isApplyConflict = (error: unknown) => applyErrorOf(error)?.code === "EDIT_CONFLICT";


export async function loadConflict(spaceId: string, item: CodeApplyItem): Promise<ApplyConflict> {
  const kind = item.kind as CodeResourceKind;
  const [live, recent] = await Promise.all([
    fetchResource(spaceId, null, kind, item.code),
    api
      .get<CodeActivityItem[]>(activityPath(spaceId, { kind: item.kind, code: item.code }))
      .catch(() => [] as CodeActivityItem[]),
  ]);
  const last = recent.find((entry) => !entry.apply || entry.apply.state === "applied");
  return { live, by: last?.created_by_name || last?.created_by || "", at: last?.at ?? "" };
}


export function rebaseItem(item: CodeApplyItem, live: CodeResourceDocument | null): CodeApplyItem {
  const { directory: _directory, ...rest } = item;
  return live
    ? { ...rest, base: { ...live.files } }
    : { ...rest, base: {}, directory: item.directory || item.code };
}
