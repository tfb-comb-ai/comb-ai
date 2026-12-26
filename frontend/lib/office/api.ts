import type { QueryClient } from "@tanstack/react-query";

import { api, API_BASE, fetchWithAuth } from "@/lib/api";
import { latestOf } from "@/lib/assistant/artifacts";
import type {
  ArtifactDetail,
  FileCreateMeta,
  FileSummary,
  OfficeContent,
  OfficeSaveMeta,
} from "@/lib/assistant.gen";

import { loadOfficeFile, rememberOfficeFile, type Progress } from "./file-cache";
import { CONVERT_TO, extensionOf, officeFormatOf, type OfficeFormat } from "./formats";









const BASE = "/assistant/files";


export const officeKey = (fileId: string) => ["assistant", "file", fileId] as const;

export const filesKey = (spaceId: string | null) => ["assistant", "files", spaceId] as const;


export type FileHome = { spaceId: string | null; sessionId?: string | null };

const homeMeta = (home: FileHome) =>
  home.sessionId ? { session_id: home.sessionId } : { space_id: home.spaceId };





export function syncFile(client: QueryClient, detail: ArtifactDetail) {
  client.setQueryData(officeKey(detail.id), detail);

  client.setQueriesData<ArtifactDetail>({ predicate: bySession(detail.id) }, detail);
  void client.invalidateQueries({ queryKey: ["assistant", "files"] });
  void client.invalidateQueries({ queryKey: ["assistant", "artifacts"] });
  announce(detail.id);
}


const bySession = (fileId: string) => (query: { queryKey: readonly unknown[] }) =>
  query.queryKey[0] === "assistant" &&
  query.queryKey[1] === "artifact" &&
  query.queryKey[3] === fileId &&
  query.queryKey[4] === false;


export function refetchFile(client: QueryClient, fileId: string): Promise<unknown> {
  announce(fileId);
  return invalidate(client, fileId);
}


export const invalidateFile = (client: QueryClient, fileId: string) => invalidate(client, fileId);

const invalidate = (client: QueryClient, fileId: string) =>
  Promise.all([
    client.invalidateQueries({ queryKey: officeKey(fileId) }),
    client.invalidateQueries({ predicate: bySession(fileId) }),
  ]);






const CHANNEL = "shuzi.office-file";

const PAGE = Math.random().toString(36).slice(2);
let channel: BroadcastChannel | null | undefined;
const channelOf = () => {
  if (channel === undefined)
    channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  return channel;
};
function announce(fileId: string) {
  try {
    channelOf()?.postMessage({ fileId, page: PAGE });
  } catch {

  }
}


export function followFileElsewhere(client: QueryClient, fileId: string): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const listener = new BroadcastChannel(CHANNEL);
  listener.onmessage = (event: MessageEvent<{ fileId?: unknown; page?: unknown }>) => {
    if (event.data?.fileId === fileId && event.data.page !== PAGE) void invalidate(client, fileId);
  };
  return () => listener.close();
}

export function listFiles(spaceId: string | null, signal?: AbortSignal): Promise<FileSummary[]> {
  const query = spaceId ? `?space_id=${encodeURIComponent(spaceId)}` : "";
  return api.get<FileSummary[]>(`${BASE}${query}`, signal);
}

export function fileDetail(fileId: string, signal?: AbortSignal): Promise<ArtifactDetail> {
  return api.get<ArtifactDetail>(`${BASE}/${fileId}`, signal);
}

export function deleteFile(fileId: string): Promise<void> {
  return api.request<void>(`${BASE}/${fileId}`, { method: "DELETE" });
}


export function patchFile(
  fileId: string,
  patch: { title?: string; pinned?: boolean },
): Promise<ArtifactDetail> {
  return api.request<ArtifactDetail>(`${BASE}/${fileId}`, { method: "PATCH", body: patch });
}




export const isPinned = (file: FileSummary) =>
  (file as FileSummary & { pinned?: boolean }).pinned === true;





export async function copyOfficeFile(file: FileSummary, title: string): Promise<ArtifactDetail> {
  const bytes = await officeFile(file.id, file.latest_version);
  return createOffice(bytes, {
    format: file.format,
    name: file.name,
    title: title.slice(0, 200),
    lossy: [],
    saved_as: "original",
    attachment_id: null,
    note: "",
    space_id: file.space_id ?? null,
  } as FileCreateMeta);
}


export function rollbackFile(fileId: string, version: number): Promise<ArtifactDetail> {
  return api.post<ArtifactDetail>(`${BASE}/${fileId}/rollback`, { version });
}

export function markFileVersion(
  fileId: string,
  version: number,
  marked: boolean,

  named: { name?: string; remark?: string } = {},
): Promise<ArtifactDetail> {
  return api.put<ArtifactDetail>(`${BASE}/${fileId}/versions/${version}/mark`, {
    marked,
    ...named,
  });
}


export function officeContentOf(text: string | undefined): OfficeContent | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as OfficeContent;
    return value && typeof value.sha256 === "string" ? value : null;
  } catch {
    return null;
  }
}





export function officeFile(
  fileId: string,
  version: number,
  signal?: AbortSignal,
  opts: { sha?: string | null; size?: number; onProgress?: Progress } = {},
): Promise<Uint8Array> {
  return loadOfficeFile(fileId, version, { ...opts, signal });
}

const latestContent = (detail: ArtifactDetail) => {
  const latest = latestOf(detail.versions);
  return { version: latest?.version ?? 0, content: officeContentOf(latest?.content) };
};


const remember = (detail: ArtifactDetail, bytes: Uint8Array) => {
  if (detail?.versions?.length)
    void rememberOfficeFile(detail.id, latestContent(detail).content?.sha256, bytes);
  return detail;
};





const prefetched = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();
export function prefetchOffice(fileId: string, opts: { now?: boolean; maxBytes?: number } = {}) {
  if (typeof window === "undefined" || prefetched.has(fileId)) return;
  const net = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } })
    .connection;
  if (net?.saveData || /(^|-)(2g|3g)$/.test(net?.effectiveType ?? "")) return;
  prefetched.add(fileId);
  const run = async () => {
    const { version, content } = latestContent(await fileDetail(fileId));
    if (!content || content.size > (opts.maxBytes ?? 64 * 1024 * 1024)) return;
    await loadOfficeFile(fileId, version, { sha: content.sha256, size: content.size });
  };
  const job = (opts.now ? run() : (queue = queue.then(run, run))).catch(() => {
    prefetched.delete(fileId);
  });
  void job;
}

let hovering: ReturnType<typeof setTimeout> | null = null;

export function hoverOffice(fileId: string | null) {
  if (hovering) clearTimeout(hovering);
  hovering = fileId ? setTimeout(() => prefetchOffice(fileId, { now: true }), 250) : null;
}

const form = (bytes: Uint8Array, name: string, meta: object) => {
  const body = new FormData();
  body.append("meta", JSON.stringify(meta));
  body.append("file", new Blob([bytes as BlobPart], { type: "application/octet-stream" }), name);
  return body;
};

export function createOffice(bytes: Uint8Array, meta: FileCreateMeta): Promise<ArtifactDetail> {
  return api
    .post<ArtifactDetail>(BASE, form(bytes, meta.name, meta))
    .then((detail) => remember(detail, bytes));
}

export function saveOffice(
  fileId: string,
  bytes: Uint8Array,
  name: string,
  meta: OfficeSaveMeta,
): Promise<ArtifactDetail> {
  return api
    .request<ArtifactDetail>(`${BASE}/${fileId}`, { method: "PUT", body: form(bytes, name, meta) })
    .then((detail) => remember(detail, bytes));
}

const stem = (name: string) => name.replace(/\.[^.]+$/, "") || name;






export async function convertOffice(
  bytes: Uint8Array,
  extension: string,
): Promise<{ bytes: Uint8Array; notes: string[] }> {
  let data = bytes;
  if (extension === "csv" || extension === "tsv") {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("gbk").decode(bytes);
    }
    data = new TextEncoder().encode(text.replace(/^\uFEFF/, ""));
  }
  const body = new FormData();
  body.append("from", extension);
  body.append("file", new Blob([data as BlobPart], { type: "application/octet-stream" }), "in");
  const response = await fetchWithAuth(`${API_BASE}${BASE}/convert`, { method: "POST", body });
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(error?.error?.message ?? `HTTP ${response.status}`);
  }
  let notes: string[] = [];
  try {
    notes = JSON.parse(decodeURIComponent(response.headers.get("x-shuzi-convert-notes") ?? "[]"));
  } catch {
    notes = [];
  }
  return { bytes: new Uint8Array(await response.arrayBuffer()), notes };
}






export async function officeFromFile(
  home: FileHome,
  file: { name: string; bytes: Uint8Array },
  opts: {
    attachmentId?: string;
    note: string;
    convertedNote: (from: string) => string;

    notText: string;
  },
): Promise<ArtifactDetail> {
  const kind = officeFormatOf(file.name);
  if (!kind) throw new Error(file.name);
  if (kind === "md") {

    try {
      new TextDecoder("utf-8", { fatal: true }).decode(file.bytes);
    } catch {
      throw new Error(opts.notText);
    }
    return createOffice(file.bytes, {
      format: "md",
      name: file.name,
      title: stem(file.name).slice(0, 200),
      lossy: [],
      saved_as: "original",
      attachment_id: opts.attachmentId ?? null,
      note: opts.note,
      ...homeMeta(home),
    } as FileCreateMeta);
  }
  let bytes = file.bytes;
  let format: OfficeFormat = kind === "convert" ? CONVERT_TO[extensionOf(file.name)]! : kind;
  let name = file.name;
  let note = opts.note;
  let warnings: { feature: string; where: string }[] = [];
  if (kind === "convert") {
    const out = await convertOffice(file.bytes, extensionOf(file.name));
    bytes = out.bytes;
    name = `${stem(file.name)}.${format}`;
    note = opts.convertedNote(file.name);
    warnings = out.notes.map((text) => ({ feature: text.slice(0, 200), where: "convert" }));
  }

  if (format === "xlsx" || format === "pptx")
    await (await import("./blank")).checkPackage(bytes, format);
  return createOffice(bytes, {
    format,
    name,
    title: stem(file.name).slice(0, 200),
    lossy: [],
    ...(warnings.length ? { report: { dropped: [], warnings } } : {}),
    saved_as: kind === "convert" ? "new" : "original",
    attachment_id: opts.attachmentId ?? null,
    note,
    ...homeMeta(home),
  } as FileCreateMeta);
}


export async function blankOffice(
  home: FileHome,
  format: OfficeFormat,
  labels: { title: string; sheet: string; note: string },
): Promise<ArtifactDetail> {
  const blank = () => import("./blank");
  const bytes =
    format === "md"
      ? new TextEncoder().encode(`# ${labels.title}\n\n`)
      : format === "pptx"
        ? await (await blank()).blankPptx(labels.title)
        : format === "xlsx"
          ? await (await blank()).xlsxOf(labels.sheet)
          : await (await blank()).blankDocx();
  return createOffice(bytes, {
    format,
    name: `${labels.title}.${format}`,
    title: labels.title,
    lossy: [],
    saved_as: "new",
    note: labels.note,
    ...homeMeta(home),
  } as FileCreateMeta);
}
