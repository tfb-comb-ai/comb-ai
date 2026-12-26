"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { api, API_BASE, fetchWithAuth } from "@/lib/api";
import { recordSeen } from "@/lib/assistant/session-status";
import { warmCraft } from "@/lib/office/craft-warm";
import {
  deleteFile,
  fileDetail,
  filesKey,
  listFiles,
  markFileVersion,
  officeKey,
  prefetchOffice,
  rollbackFile,
  syncFile,
} from "@/lib/office/api";
import type {
  AttachmentMeta,
  ArtifactDetail,
  ArtifactSummary,
  FeedbackOut,
  FeedbackSave,
  SessionContext,
  SessionDetail,
  SessionOut,
  SessionPatch,
  ShareCreate,
  ShareCreated,
  ShareOut,
  SharedArtifactContent,
  SharedView,
} from "@/lib/assistant.gen";

const BASE = "/assistant/sessions";
const SESSIONS = ["assistant", "sessions"] as const;

export function useSessions(q: string, archived: boolean, enabled = true) {
  const params = new URLSearchParams({ archived: String(archived) });
  if (q.trim()) params.set("q", q.trim());
  return useQuery({
    queryKey: [...SESSIONS, { q: q.trim(), archived }],
    enabled,
    queryFn: ({ signal }) => api.get<SessionOut[]>(`${BASE}?${params}`, signal),
    placeholderData: keepPreviousData,

    refetchInterval: (query) => (query.state.data?.some((s) => s.generating) ? 3000 : false),
  });
}


export function useMarkSeen(sessionId: string | null, visible: boolean) {

  const sessions = useSessions("", false, visible && !!sessionId);
  useEffect(() => {
    if (!visible || !sessionId) return;
    const session = sessions.data?.find((s) => s.id === sessionId);
    if (session) recordSeen([session], sessionId);
  }, [visible, sessionId, sessions.data]);
}





export function useSession(id: string | null, enabled = true, scope = "") {
  return useQuery({
    queryKey: ["assistant", "session", id, scope],
    enabled: enabled && !!id,
    queryFn: ({ signal }) => api.get<SessionDetail>(`${BASE}/${id}`, signal),

    staleTime: 0,
    gcTime: 0,
  });
}


export function useSessionGenerating(sessionId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["assistant", "session-generating", sessionId],
    enabled: enabled && !!sessionId,
    queryFn: ({ signal }) => api.get<SessionDetail>(`${BASE}/${sessionId}`, signal),
    staleTime: 0,
    refetchInterval: 1000,
    retry: false,
  });
}

function useInvalidateSessions() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: SESSIONS });
}

export function useCreateSession() {
  const invalidate = useInvalidateSessions();
  return useMutation({

    mutationFn: (spaceId?: string) =>
      api.post<SessionOut>(BASE, spaceId ? { space_id: spaceId } : {}),
    onSuccess: invalidate,
  });
}

export function usePatchSession() {
  const invalidate = useInvalidateSessions();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: SessionPatch }) =>
      api.request<SessionOut>(`${BASE}/${id}`, { method: "PATCH", body: patch }),
    onSuccess: invalidate,
  });
}

export function useDeleteSession() {
  const invalidate = useInvalidateSessions();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`${BASE}/${id}`),
    onSuccess: invalidate,
  });
}


export function useRefreshSessions() {
  return useInvalidateSessions();
}





export function useSetArtifactStyle(sessionId: string | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ artifactId, style }: { artifactId: string; style: string }) =>
      api.post<ArtifactDetail>(`${BASE}/${sessionId}/artifacts/${artifactId}/style`, { style }),
    onSuccess: (_saved, { artifactId }) => {
      void client.invalidateQueries({ queryKey: ["assistant", "artifact", sessionId, artifactId] });
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sessionId] });
    },
  });
}


function refreshArtifact(client: QueryClient, sessionId: string | null, artifactId: string) {
  void client.invalidateQueries({ queryKey: ["assistant", "artifact", sessionId, artifactId] });
  void client.invalidateQueries({ queryKey: ["assistant", "artifacts", sessionId] });
}





export function useRollbackArtifact(sessionId: string | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ artifactId, version }: { artifactId: string; version: number }) =>
      api.post<ArtifactDetail>(`${BASE}/${sessionId}/artifacts/${artifactId}/rollback`, {
        version,
      }),
    onSuccess: (_saved, { artifactId }) => refreshArtifact(client, sessionId, artifactId),
  });
}


export function useMarkArtifactVersion(sessionId: string | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      artifactId,
      version,
      marked,
      name,
      remark,
    }: {
      artifactId: string;
      version: number;
      marked: boolean;

      name?: string;
      remark?: string;
    }) =>
      api.put<ArtifactDetail>(
        `${BASE}/${sessionId}/artifacts/${artifactId}/versions/${version}/mark`,
        { marked, ...(name ? { name, remark: remark ?? "" } : {}) },
      ),
    onSuccess: (_saved, { artifactId }) => refreshArtifact(client, sessionId, artifactId),
  });
}





export function useFiles(spaceId: string | null, enabled = true) {
  const files = useQuery({
    queryKey: filesKey(spaceId),
    enabled,
    queryFn: ({ signal }) => listFiles(spaceId, signal),
  });


  useEffect(() => {
    if (!files.data?.length) return;
    warmCraft(files.data.map((f) => f.format));


    const recent = [...files.data]
      .filter((f) => f.size <= 16 * 1024 * 1024)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      .slice(0, 2);
    const timer = setTimeout(() => recent.forEach((f) => prefetchOffice(f.id)), 3000);
    return () => clearTimeout(timer);
  }, [files.data]);
  return files;
}


export function useFile(fileId: string | null) {
  return useQuery({
    queryKey: officeKey(fileId ?? ""),
    enabled: !!fileId,
    queryFn: ({ signal }) => fileDetail(fileId!, signal),
    staleTime: 0,
    retry: false,
  });
}


export function useDeleteFile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) => deleteFile(fileId),
    onSuccess: (_done, fileId) => {
      client.removeQueries({ queryKey: officeKey(fileId) });
      void client.invalidateQueries({ queryKey: ["assistant", "files"] });
      void client.invalidateQueries({ queryKey: ["assistant", "artifacts"] });
    },
  });
}


export function useRollbackFile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ artifactId, version }: { artifactId: string; version: number }) =>
      rollbackFile(artifactId, version),
    onSuccess: (detail) => syncFile(client, detail),
  });
}

export function useMarkFileVersion() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      artifactId,
      version,
      marked,
      name,
      remark,
    }: {
      artifactId: string;
      version: number;
      marked: boolean;
      name?: string;
      remark?: string;
    }) => markFileVersion(artifactId, version, marked, name ? { name, remark: remark ?? "" } : {}),
    onSuccess: (detail) => syncFile(client, detail),
  });
}


export function useArtifacts(sessionId: string | null) {
  return useQuery({
    queryKey: ["assistant", "artifacts", sessionId],
    enabled: !!sessionId,
    queryFn: ({ signal }) => api.get<ArtifactSummary[]>(`${BASE}/${sessionId}/artifacts`, signal),
  });
}





export function useArtifact(sessionId: string | null, artifactId: string | null, admin = false) {
  const base = admin ? "/assistant/admin/sessions" : BASE;
  return useQuery({
    queryKey: ["assistant", "artifact", sessionId, artifactId, admin],
    enabled: !!sessionId && !!artifactId,
    queryFn: ({ signal }) =>
      api.get<ArtifactDetail>(`${base}/${sessionId}/artifacts/${artifactId}`, signal),
    staleTime: 0,
  });
}


const sharesKey = (sessionId: string | null) => ["assistant", "shares", sessionId] as const;

export function useShares(sessionId: string | null) {
  return useQuery({
    queryKey: sharesKey(sessionId),
    enabled: !!sessionId,
    queryFn: ({ signal }) => api.get<ShareOut[]>(`${BASE}/${sessionId}/shares`, signal),
    staleTime: 0,
  });
}


export function useCreateShare(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ShareCreate) => api.post<ShareCreated>(`${BASE}/${sessionId}/shares`, body),
    onSuccess: () => client.invalidateQueries({ queryKey: sharesKey(sessionId) }),
  });
}

export function useRevokeShare(sessionId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (shareId: string) => api.delete<void>(`/assistant/shares/${shareId}`),
    onSuccess: () => client.invalidateQueries({ queryKey: sharesKey(sessionId) }),
  });
}



export function useShare(token: string | null) {
  return useQuery({
    queryKey: ["assistant", "share", token],
    enabled: !!token,
    queryFn: () => api.post<SharedView>("/assistant/shares/open", { token }),
    staleTime: Infinity,
    gcTime: 30_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

export type SharedArtifactDetail = ArtifactDetail & { text_removed: boolean };


export function useSharedArtifact(token: string | null, artifactId: string | null) {
  return useQuery({
    queryKey: ["assistant", "share-artifact", token, artifactId],
    enabled: !!token && !!artifactId,
    queryFn: async (): Promise<SharedArtifactDetail> => {
      const found = await api.post<SharedArtifactContent>("/assistant/shares/artifact", {
        token,
        artifact_id: artifactId,
      });
      const at = new Date().toISOString();
      return {
        id: found.id,
        kind: found.kind,
        title: found.title,
        latest_version: found.version,
        created_at: at,
        updated_at: at,
        versions: [{ version: found.version, content: found.content, created_at: at }],
        text_removed: found.text_removed,
      };
    },
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
}


export const assistantSessions = {
  reload: (id: string) => api.get<SessionDetail>(`${BASE}/${id}`),
  stop: (id: string) => api.post<void>(`${BASE}/${id}/stop`, {}),

  steer: (id: string, item: { id: string; text: string }) =>
    api.post<{ accepted: boolean }>(`${BASE}/${id}/steer`, item),
  withdrawSteer: (id: string, steerId: string) =>
    api.delete<{ withdrawn: boolean }>(`${BASE}/${id}/steer/${encodeURIComponent(steerId)}`),

  fork: (id: string, messageId: string, model: string | null) =>
    api.post<SessionOut>(`${BASE}/${id}/fork`, {
      message_id: messageId,
      ...(model ? { model } : {}),
    }),

  carry: (id: string, from: string, to: string, model: string | null) =>
    api.post<SessionDetail>(`${BASE}/${id}/carry`, {
      from_message_id: from,
      to_message_id: to,
      ...(model ? { model } : {}),
    }),

  uploadAttachment: (id: string, form: FormData) =>
    api.post<AttachmentMeta>(`${BASE}/${id}/attachments`, form),

  attachmentText: (id: string, attachmentId: string) =>
    api.get<{ text: string }>(`${BASE}/${id}/attachments/${attachmentId}/text`),

  attachmentRaw: async (id: string, attachmentId: string) =>
    (await fetchWithAuth(`${API_BASE}${BASE}/${id}/attachments/${attachmentId}/raw`)).blob(),
  switchHead: (id: string, messageId: string) =>
    api.request<SessionDetail>(`${BASE}/${id}/head`, {
      method: "PUT",
      body: { message_id: messageId },
    }),
};


export function useAttachments(sessionId: string | null) {
  return useQuery({
    queryKey: ["assistant", "attachments", sessionId],
    enabled: !!sessionId,
    queryFn: ({ signal }) => api.get<AttachmentMeta[]>(`${BASE}/${sessionId}/attachments`, signal),
  });
}

const contextKey = (sessionId: string | null) => ["assistant", "context", sessionId] as const;


export function useSessionContext(sessionId: string | null) {
  return useQuery({
    queryKey: contextKey(sessionId),
    enabled: !!sessionId,
    queryFn: ({ signal }) => api.get<SessionContext>(`${BASE}/${sessionId}/context`, signal),
    staleTime: 0,
  });
}

export function useInvalidateSessionContext() {
  const client = useQueryClient();
  return (sessionId: string | null) =>
    client.invalidateQueries({ queryKey: contextKey(sessionId) });
}


export function useCompactSession(sessionId: string | null) {
  const client = useQueryClient();
  return useMutation({

    mutationFn: (keep?: string) =>
      api.post<SessionContext>(
        `${BASE}/${sessionId}/compact`,
        keep?.trim() ? { keep: keep.trim() } : {},
      ),
    onSuccess: (context) => client.setQueryData(contextKey(sessionId), context),
  });
}


export const feedbackApi = {
  save: (sessionId: string, messageId: string, body: FeedbackSave) =>
    api.put<FeedbackOut>(`${BASE}/${sessionId}/messages/${messageId}/feedback`, body),
  withdraw: (sessionId: string, messageId: string) =>
    api.delete<void>(`${BASE}/${sessionId}/messages/${messageId}/feedback`),
};
