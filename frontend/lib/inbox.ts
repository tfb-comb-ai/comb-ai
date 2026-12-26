"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./api";
import { codeOfInstance } from "./assistant/context-label";
import { editorHref } from "./assistant/proposal-view";
import { reportId } from "./code-change";
import { codeApi } from "./code-repo";
import type {
  CodeDraft,
  DatasetSpec,
  Inbox,
  InboxNotice,
  InboxTodo,
  WorkflowSummary,
} from "./contracts.gen";
import { isCodeReport } from "./report-code";
import { settingsHref } from "./settings-route";






export const INBOX_KEY = ["code", "inbox"];

export function useInbox() {
  return useQuery({
    queryKey: INBOX_KEY,
    queryFn: ({ signal }) => api.get<Inbox>("/inbox", signal),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}


export function useMarkRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api.post<void>("/inbox/read", { ids }),
    onMutate: async (ids) => {

      await client.cancelQueries({ queryKey: INBOX_KEY });
      client.setQueryData<Inbox>(
        INBOX_KEY,
        (inbox) =>
          inbox && {
            ...inbox,
            notices: inbox.notices.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)),
          },
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: INBOX_KEY }),
  });
}


export function groupBySpace(
  items: InboxTodo[],
  currentId: string | undefined,
): [string | null, InboxTodo[]][] {
  const groups = new Map<string | null, InboxTodo[]>();
  for (const item of items) {
    const key = item.space_id ?? null;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups].sort(([a], [b]) => Number(b === currentId) - Number(a === currentId));
}


async function resourcePath(spaceId: string, kind: string, code: string): Promise<string> {
  if (isCodeReport(kind)) return editorHref(kind, code, await reportId(spaceId, kind, code));
  if (kind === "workflow" || kind === "table") {
    const rows = await api
      .get<(WorkflowSummary | DatasetSpec)[]>(kind === "workflow" ? "/flows" : "/datasets")
      .catch(() => []);
    const id =
      rows.find((r) => r.space_id === spaceId && codeOfInstance(r.id) === code)?.id ?? code;
    const page = kind === "workflow" ? "/workflows/edit" : "/admin/datasets/edit";
    return `${page}?id=${encodeURIComponent(id)}`;
  }
  if (kind === "model" || kind === "dataset" || kind === "doc") return editorHref(kind, code);
  return "/code";
}


export async function todoPath(todo: InboxTodo): Promise<string> {
  if (todo.kind === "sso_pending") return "/admin/providers";
  if (todo.kind === "import_data") return "/data-factory";
  if (todo.kind === "row_policy_stale")
    return todo.space_id
      ? settingsHref({ scope: "spaces", section: "row-policy", targetSpace: todo.space_id })
      : settingsHref({ scope: "spaces", section: "overview" });
  const spaceId = todo.space_id ?? "";
  if (todo.source === "apply") {
    const first = todo.resources?.[0];
    return first ? resourcePath(spaceId, first.kind, first.code) : "/code";
  }
  if (todo.kind === "failed") return "/code";
  return returnedPath(spaceId, todo.id);
}


export async function noticePath(notice: InboxNotice): Promise<string> {
  const spaceId = notice.space_id ?? "";
  if (notice.source === "change") {
    return notice.kind === "returned"
      ? returnedPath(spaceId, notice.ref_id)
      : `/code?change=${encodeURIComponent(notice.ref_id)}`;
  }
  const first = notice.resources?.[0];
  if (first) return resourcePath(spaceId, first.kind, first.code);
  return notice.source === "data" ? "/data-factory" : "/code";
}


async function returnedPath(spaceId: string, changeId: string): Promise<string> {
  const draft = await api.get<CodeDraft | null>(codeApi(spaceId, "/draft")).catch(() => null);
  const item = draft?.id === changeId ? draft.items?.[0] : undefined;
  if (!item) return `/code?change=${encodeURIComponent(changeId)}`;

  if (isCodeReport(item.kind) && item.status === "added") return editorHref(item.kind, item.code);
  return resourcePath(spaceId, item.kind, item.code);
}
