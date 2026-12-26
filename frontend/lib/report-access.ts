
import { request } from "@/lib/api";
import type {
  AccessReport,
  EmbedReport,
  EmbedShare,
  EmbedShareCreate,
  EmbedShareCreated,
  NativeQueryRequest,
  NativeQueryResult,
  ReportViewIn,
} from "@/lib/contracts.gen";

const base = (spaceId: string, fileId: string) =>
  `/spaces/${encodeURIComponent(spaceId)}/files/${encodeURIComponent(fileId)}`;

export const listShares = (spaceId: string, fileId: string) =>
  request<EmbedShare[]>(`${base(spaceId, fileId)}/embeds`);

export const createShare = (spaceId: string, fileId: string, body: EmbedShareCreate) =>
  request<EmbedShareCreated>(`${base(spaceId, fileId)}/embeds`, { method: "POST", body });

export const revokeShare = (spaceId: string, fileId: string, shareId: string) =>
  request<void>(`${base(spaceId, fileId)}/embeds/${encodeURIComponent(shareId)}`, {
    method: "DELETE",
  });

export const fetchAccessReport = (spaceId: string, fileId: string, days: number) =>
  request<AccessReport>(`${base(spaceId, fileId)}/access-log?days=${days}`);


export function recordView(
  spaceId: string,
  fileId: string,
  body: ReportViewIn = { channel: "app" },
) {
  return request<void>(`${base(spaceId, fileId)}/views`, { method: "POST", body }).catch(
    () => undefined,
  );
}


export function parentOrigin(): string {
  if (typeof window === "undefined" || window.parent === window) return "";
  const ancestors = (window.location as Location & { ancestorOrigins?: DOMStringList })
    .ancestorOrigins;
  if (ancestors && ancestors.length > 0) return ancestors[0];
  try {
    return document.referrer ? new URL(document.referrer).origin : "";
  } catch {
    return "";
  }
}

function embedHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Shuzi-Embed-Parent": parentOrigin(),
    "X-Shuzi-Embed-Referrer":
      typeof document === "undefined" ? "" : document.referrer.slice(0, 500),
  };
  if (token) headers["X-Shuzi-Embed-Token"] = token;
  return headers;
}

async function anonymous<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...embedHeaders(token),
    },
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text;
    try {
      message = JSON.parse(text)?.error?.message ?? text;
    } catch {

    }
    throw Object.assign(new Error(message || `HTTP ${response.status}`), {
      status: response.status,
    });
  }
  return (text ? JSON.parse(text) : undefined) as T;
}


export const sharerEmbed = {
  report: (token: string) => anonymous<EmbedReport>("/embed/report", token),
  query: (token: string, body: NativeQueryRequest) =>
    anonymous<NativeQueryResult>("/embed/query", token, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};


export const viewerEmbed = {
  report: (shareId: string) =>
    request<EmbedReport>(`/embed/shares/${encodeURIComponent(shareId)}`, {
      headers: embedHeaders(),
    }),
};

export function embedUrl(path: string): string {
  return typeof window === "undefined" ? path : new URL(path, window.location.origin).toString();
}

export function iframeSnippet(url: string, title: string): string {
  const safe = title.replace(/"/g, "&quot;");
  return `<iframe src="${url}" title="${safe}" width="100%" height="900" style="border:0" loading="lazy"></iframe>`;
}
