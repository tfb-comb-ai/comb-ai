







import { toast } from "sonner";

import { ApiError } from "@/lib/api";
import { portalApi } from "@/lib/portal";
import { pt } from "@/lib/portal-text";

export type PendingPublish = {
  spaceId: string;
  code: string;
  sectionId: string;
  title: string;
};

const KEY = "shuzi.portal.pending-publish";

function read(): PendingPublish[] {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as PendingPublish[]) : [];
  } catch {
    return [];
  }
}
function write(list: PendingPublish[]) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(list.slice(-20)));
  } catch {

  }
}

export function rememberPublish(entry: PendingPublish): void {
  write([...read().filter((p) => !(p.spaceId === entry.spaceId && p.code === entry.code)), entry]);
}

export type Settled = { title: string; ok: boolean; message?: string };


export async function settlePortalPublish(
  spaceId: string,
  items: readonly { kind: string; code: string; status: string }[],
  live = true,
): Promise<Settled[]> {
  const pending = read();
  const done: Settled[] = [];
  for (const item of items) {
    if (item.kind !== "dataapp" || item.status !== "applied") continue;
    const entry = pending.find((p) => p.spaceId === spaceId && p.code === item.code);
    if (!entry) continue;
    if (!live) {

      done.push({ title: entry.title, ok: false, message: pt.publishAfterLive() });
      continue;
    }
    try {
      await portalApi.create(spaceId, {
        kind: "item",
        parent_id: entry.sectionId,
        ref: { type: "report", kind: "dataapp", code: entry.code, origin: "assistant" },
        title: entry.title,
      });
      done.push({ title: entry.title, ok: true });
    } catch (error) {

      done.push({
        title: entry.title,
        ok: false,
        message: error instanceof ApiError ? error.message : String(error),
      });
    }
    write(read().filter((p) => p !== entry && !(p.spaceId === spaceId && p.code === entry.code)));
  }
  return done;
}

export function announcePublished(done: Settled[]): void {
  for (const item of done)
    if (item.ok) toast.success(pt.publishedToCenter(item.title));
    else toast.warning(pt.publishNotAdded(item.title, item.message ?? ""));
}
