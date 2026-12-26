"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { useSpace } from "@/components/space-provider";
import { t as draftText } from "@/lib/draft-text";

import { ApiError, api, request } from "./api";
import { atLeast, codeApi } from "./code-repo";
import type {
  CollectionColumnValues,
  CodeChangeSummary,
  CodeDraft,
  CodeRepoSummary,
  CodeResource,
  CodeResourceDocument,
  CodeResourceSave,
  PreviewFilters,
  PreviewValues,
  RunRecord,
} from "./contracts.gen";
import { applyStateOf, readRef } from "./code-apply";
import { askSaveConflict, isEditConflict } from "./save-conflict";
import { useSpaceIdentity } from "./space-hooks";












export type CodeResourceKind = CodeResource["kind"];




export const draftPath = (spaceId: string) => codeApi(spaceId, "/draft");


export type DraftRef = {
  id: string;
  title: string;
  status: CodeDraft["status"];

  changed: number;

  returned: CodeDraft["returned"];
};

export const toDraftRef = (draft: CodeDraft | null | undefined, title: string): DraftRef | null =>
  draft
    ? {
        id: draft.id,
        title,
        status: draft.status,
        changed: draft.changed,
        returned: draft.returned ?? null,
      }
    : null;


export async function ensureDraftRef(
  current: DraftRef | null,
  create: () => Promise<CodeDraft>,
  title: string,
): Promise<DraftRef> {
  return current ?? toDraftRef(await create(), title)!;
}


export const isEditable = (change: Pick<CodeChangeSummary, "status"> | null | undefined) =>
  change?.status === "open" || change?.status === "review";


export function resourcePath(
  spaceId: string,
  change: string | null,
  kind: CodeResourceKind,
  code: string,
): string {
  const suffix = `${encodeURIComponent(kind)}/${encodeURIComponent(code)}`;
  return change
    ? codeApi(spaceId, `/changes/${encodeURIComponent(change)}/resources/${suffix}`)
    : codeApi(spaceId, `/resources/${suffix}`);
}


export const baseOf = (
  document: Pick<CodeResourceDocument, "files"> | null | undefined,
): Record<string, string> => (document?.files as Record<string, string> | undefined) ?? {};


export const errorsOf = (document: CodeResourceDocument | null | undefined) =>
  (document?.issues ?? []).filter((issue) => issue.severity === "error");




export async function fetchResource(
  spaceId: string,
  change: string | null,
  kind: CodeResourceKind,
  code: string,
  signal?: AbortSignal,
): Promise<CodeResourceDocument | null> {
  try {
    return await api.get<CodeResourceDocument>(resourcePath(spaceId, change, kind, code), signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}


export async function fetchResourceAt(
  spaceId: string,
  kind: CodeResourceKind,
  code: string,
  at: string,
  parent: boolean,
  signal?: AbortSignal,
): Promise<CodeResourceDocument | null> {
  const path = `${resourcePath(spaceId, null, kind, code)}?at=${at}&parent=${parent}`;
  try {
    return await api.get<CodeResourceDocument>(path, signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}








export async function liveIsApplied(
  spaceId: string,
  kind: CodeResourceKind,
  code: string,
  commit: string | null | undefined,
  live: CodeResourceDocument,
): Promise<boolean> {
  if (!commit) return false;
  const read = () => fetchResourceAt(spaceId, kind, code, commit, false);
  const at = await read().catch(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return read().catch(() => null);
  });
  const files = (doc: CodeResourceDocument) =>
    JSON.stringify(
      Object.entries(baseOf(doc))
        .filter(([path]) => !(kind === "model" && /(^|\/)metrics\.yaml$/.test(path)))
        .sort(),
    );
  return !!at && files(at) === files(live);
}






export async function saveResource(
  spaceId: string,
  change: string,
  kind: CodeResourceKind,
  code: string,
  body: CodeResourceSave,
): Promise<CodeResourceDocument> {
  const path = resourcePath(spaceId, change, kind, code);
  try {
    return await api.put<CodeResourceDocument>(path, body);
  } catch (error) {
    if (!isEditConflict(error)) throw error;
    const choice = await askSaveConflict({ kind, code });
    if (choice !== "overwrite") throw error;
    const latest = await fetchResource(spaceId, change, kind, code);
    return api.put<CodeResourceDocument>(path, { ...body, base: baseOf(latest) });
  }
}

export async function deleteResource(
  spaceId: string,
  change: string,
  kind: CodeResourceKind,
  code: string,
  base: Record<string, string>,
): Promise<void> {
  const path = resourcePath(spaceId, change, kind, code);
  try {
    return await request<void>(path, { method: "DELETE", body: { base } });
  } catch (error) {
    if (!isEditConflict(error)) throw error;
    const choice = await askSaveConflict({ kind, code });
    if (choice !== "overwrite") throw error;
    const latest = await fetchResource(spaceId, change, kind, code);
    return request<void>(path, { method: "DELETE", body: { base: baseOf(latest) } });
  }
}

export const listResources = (spaceId: string, change: string | null, signal?: AbortSignal) =>
  api.get<CodeResource[]>(
    change
      ? codeApi(spaceId, `/changes/${encodeURIComponent(change)}/resources`)
      : codeApi(spaceId, "/resources"),
    signal,
  );





export const previewTable = (
  spaceId: string,
  change: string,
  code: string,
  tableId: string,
  filters?: PreviewFilters,
) =>
  api.post<{ job_id: string }>(
    codeApi(
      spaceId,
      `/changes/${encodeURIComponent(change)}/preview/datasets/${encodeURIComponent(code)}/tables/${encodeURIComponent(tableId)}`,
    ),
    filters,
  );





export const previewValues = (
  spaceId: string,
  change: string,
  code: string,
  tableId: string,
  body: PreviewValues,
) =>
  api.post<CollectionColumnValues>(
    codeApi(
      spaceId,
      `/changes/${encodeURIComponent(change)}/preview/datasets/${encodeURIComponent(code)}/tables/${encodeURIComponent(tableId)}/values`,
    ),
    body,
  );





export const runWorkflowInChange = (
  spaceId: string,
  change: string,
  code: string,
  body: { until?: string | null; node_id?: string | null; params: Record<string, string> },
) =>
  api.post<RunRecord>(
    codeApi(
      spaceId,
      `/changes/${encodeURIComponent(change)}/workflows/${encodeURIComponent(code)}/runs`,
    ),
    body,
  );




export function useCodeRepo() {
  const { current } = useSpace();
  const { tenant, actor } = useSpaceIdentity();
  const spaceId = current?.id;
  const query = useQuery({
    queryKey: ["code", `${tenant}:${actor}`, spaceId],
    queryFn: ({ signal }) => api.get<CodeRepoSummary>(codeApi(spaceId!), signal),
    enabled: !!spaceId && !!actor,
  });
  return {
    repo: query.data,
    level: query.data?.level,
    canEdit: atLeast(query.data?.level, "edit"),
    isLoading: query.isPending,
  };
}







export function invalidateSpaceReports(client: QueryClient, spaceId: string) {
  return Promise.all([
    client.invalidateQueries({
      predicate: (query) => query.queryKey[0] === "code" && query.queryKey[2] === spaceId,
    }),
    client.invalidateQueries({ queryKey: ["library", spaceId] }),
    client.invalidateQueries({ queryKey: ["library-folders", spaceId] }),
    client.invalidateQueries({ queryKey: ["report-file", spaceId] }),
  ]);
}





export function useApplyStateIn(spaceId: string | null | undefined) {
  const { tenant, actor } = useSpaceIdentity();
  const identity = `${tenant}:${actor}`;
  const enabled = !!spaceId && !!actor;
  const draft = useQuery({
    queryKey: ["code", identity, spaceId ?? "", "draft"],
    queryFn: ({ signal }) => api.get<CodeDraft | null>(draftPath(spaceId!), signal),
    enabled,
  });
  const repo = useQuery({
    queryKey: ["code", identity, spaceId ?? ""],
    queryFn: ({ signal }) => api.get<CodeRepoSummary>(codeApi(spaceId!), signal),
    enabled,
  });
  return {
    state: applyStateOf(repo.data, draft.data),
    loaded: repo.isSuccess && draft.isSuccess,

    draftId: draft.data?.id ?? null,
  };
}

export type CurrentChange = ReturnType<typeof useCodeChange>;

export function useCodeChange() {
  const { current: space } = useSpace();
  const { tenant, actor } = useSpaceIdentity();
  const client = useQueryClient();
  const spaceId = space?.id ?? "";
  const identity = `${tenant}:${actor}`;
  const queryKey = ["code", identity, spaceId, "draft"] as const;
  const title = draftText.draftTitle();
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<CodeDraft | null>(draftPath(spaceId), signal),
    enabled: !!spaceId && !!actor,
  });
  const current = toDraftRef(query.data, title);

  const repo = useQuery({
    queryKey: ["code", identity, spaceId],
    queryFn: ({ signal }) => api.get<CodeRepoSummary>(codeApi(spaceId), signal),
    enabled: !!spaceId && !!actor,
  });
  const apply = applyStateOf(repo.data, query.data);

  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: ["code", identity, spaceId] }),
    [client, identity, spaceId],
  );

  const create = useCallback(
    async (_title?: string) =>
      ensureDraftRef(
        current,
        async () => {
          const made = await api.post<CodeDraft>(draftPath(spaceId));
          client.setQueryData(queryKey, made);
          await refresh();
          return made;
        },
        title,
      ),
    [current, spaceId, client, refresh, title],
  );

  const ensure = useCallback(async (_title?: string) => (await create()).id, [create]);

  const discard = useCallback(async () => {
    await api.delete(draftPath(spaceId));
    client.setQueryData(queryKey, null);
    await refresh();
  }, [spaceId, client, refresh]);

  return {
    spaceId,
    identity,
    ready: !!spaceId && !!actor,
    current,

    apply,
    isLoading: query.isPending && !!spaceId,
    ensure,

    create,
    discard,
    refresh,
  };
}





export function useCodeResource(kind: CodeResourceKind, code: string | null) {
  const change = useCodeChange();

  const ref = readRef(change.apply, change.current?.id ?? null, kind, code);
  const query = useQuery({
    queryKey: ["code", change.identity, change.spaceId, "resource", ref, kind, code],
    queryFn: ({ signal }) => fetchResource(change.spaceId, ref, kind, code!, signal),
    enabled: change.ready && !!code,
  });
  return { ...query, change, ref };
}






export function useLiveResource(
  change: CurrentChange,
  kind: CodeResourceKind,
  code: string | null,
): CodeResourceDocument | null | undefined {
  const query = useQuery({
    queryKey: ["code", change.identity, change.spaceId, "resource", null, kind, code],
    queryFn: ({ signal }) => fetchResource(change.spaceId, null, kind, code!, signal),
    enabled: change.ready && !!code && !!change.current,
  });
  return query.isSuccess ? query.data : undefined;
}


export function useCodeResources() {
  const change = useCodeChange();
  const ref = change.current?.id ?? null;
  return useQuery({
    queryKey: ["code", change.identity, change.spaceId, "resources", ref],
    queryFn: ({ signal }) => listResources(change.spaceId, ref, signal),
    enabled: change.ready,
  });
}



const REPORT_NAMESPACE = "6f1c2a52-9a3b-5b7e-8d0f-0c6a6f1a2b3c";

const hexBytes = (uuid: string) =>
  Uint8Array.from(uuid.replaceAll("-", "").match(/../g) ?? [], (pair) => parseInt(pair, 16));


export async function uuid5(namespace: string, name: string): Promise<string> {
  const text = new TextEncoder().encode(name);
  const input = new Uint8Array(16 + text.length);
  input.set(hexBytes(namespace));
  input.set(text, 16);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", input)).slice(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}


export const reportId = (
  spaceId: string,
  kind: CodeResourceKind,
  code: string,
  environment = "production",
) =>
  uuid5(
    REPORT_NAMESPACE,
    environment === "production"
      ? `${spaceId}:${kind}:${code}`
      : `${spaceId}:${environment}:${kind}:${code}`,
  );
