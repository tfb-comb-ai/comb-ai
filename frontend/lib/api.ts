







import { translate } from "@/i18n/runtime";
import type { ErrorEnvelope } from "./contracts.gen";
import { parseServerTiming } from "./perf/server-timing";

export const API_BASE = "/api/v1";

const ACCESS_KEY = "shuzi.access_token";
const REFRESH_KEY = "shuzi.refresh_token";
const ENVIRONMENT_KEY = "shuzi.environment";






export type ViewingEnvironment = { id: string; name: string; spaceId: string; spaceName: string };

export function viewingEnvironment(): ViewingEnvironment | null {
  try {
    const raw = sessionStorage.getItem(ENVIRONMENT_KEY);
    return raw ? (JSON.parse(raw) as ViewingEnvironment) : null;
  } catch {
    return null;
  }
}

export function setViewingEnvironment(value: ViewingEnvironment | null): void {
  try {
    if (value) sessionStorage.setItem(ENVIRONMENT_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(ENVIRONMENT_KEY);
  } catch {

  }
}


function identityHeaders(access: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (access) headers.Authorization = `Bearer ${access}`;
  const environment = viewingEnvironment();
  if (environment) headers["X-Shuzi-Environment"] = environment.id;
  return headers;
}








export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId: string | null;
  readonly messageKey: string | null;
  readonly params: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status: number,
    requestId: string | null,
    messageKey: string | null = null,
    params: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.messageKey = messageKey;
    this.params = params;
    Object.defineProperty(this, "message", {
      configurable: true,
      get: () =>
        this.messageKey
          ? translate(this.messageKey, { ...this.params, defaultValue: message })
          : message,
    });
  }


  get isAuthError(): boolean {
    return this.code === "UNAUTHENTICATED" || this.code === "TOKEN_EXPIRED";
  }
}



export const tokens = {
  get access(): string | null {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(ACCESS_KEY);
  },
  get refresh(): string | null {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(REFRESH_KEY);
  },
  save(access: string, refresh?: string | null): void {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(ACCESS_KEY, access);
    if (refresh) window.localStorage.setItem(REFRESH_KEY, refresh);
  },
  clear(): void {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(ACCESS_KEY);
    window.localStorage.removeItem(REFRESH_KEY);

    if (typeof caches !== "undefined")
      void caches.delete("shuzi-office-files-v1").catch(() => undefined);
  },
};




export function logout(): void {
  const refresh = tokens.refresh;
  if (refresh)
    void fetch(`${API_BASE}/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ refresh_token: refresh }).toString(),
      keepalive: true,
    }).catch(() => undefined);
  tokens.clear();
}




export type ResponseMeta = {
  requestId: string | null;

  perfRecorded: boolean;

  serverTiming: Record<string, number>;

  bytes: number;
  startedAt: number;
  finishedAt: number;
};

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;

  raw?: boolean;

  headers?: Record<string, string>;




  onMeta?: (meta: ResponseMeta) => void;
}

async function toError(response: Response): Promise<ApiError> {
  let requestId = response.headers.get("X-Request-Id");
  let code = "INTERNAL";
  let message = translate("common:requestFailed", { status: response.status });
  let messageKey: string | null = null;
  let params: Record<string, unknown> = {};
  try {
    const payload = (await response.json()) as Partial<ErrorEnvelope>;
    if (payload?.error) {
      code = payload.error.code ?? code;
      message = payload.error.message ?? message;
      const error = payload.error as typeof payload.error & {
        message_key?: string | null;
        params?: Record<string, unknown>;
      };
      messageKey = error.message_key ?? null;
      params = error.params ?? {};


      requestId ??= payload.error.request_id ?? null;
    }
  } catch {

  }
  return new ApiError(code, message, response.status, requestId, messageKey, params);
}

type Credentials = { access: string | null; refresh: string | null };
type RefreshAttempt = { before: Credentials; promise: Promise<Credentials | null> };
const credentials = (): Credentials => ({ access: tokens.access, refresh: tokens.refresh });
const sameCredentials = (left: Credentials, right: Credentials) =>
  left.access === right.access && left.refresh === right.refresh;


function accountOf(token: string | null): string | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as {
      sub?: unknown;
      tenant_id?: unknown;
    };
    return typeof claims.sub === "string" && claims.sub
      ? `${String(claims.tenant_id ?? "default")}/${claims.sub}`
      : null;
  } catch {
    return null;
  }
}


function renewedElsewhere(before: Credentials, current: Credentials): boolean {
  if (!current.access || sameCredentials(before, current)) return false;
  const who = accountOf(before.refresh);
  return who !== null && who === accountOf(current.refresh);
}


function refreshUnavailable(status: number): ApiError {
  return new ApiError(
    "UPSTREAM_UNAVAILABLE",
    translate("common:requestFailed", { status }),
    status,
    null,
  );
}






let refreshing: RefreshAttempt | null = null;
let completedRefresh: { before: Credentials; after: Credentials } | null = null;

async function refreshAccessToken(before: Credentials): Promise<Credentials | null> {
  const current = credentials();
  if (
    completedRefresh &&
    sameCredentials(completedRefresh.before, before) &&
    sameCredentials(completedRefresh.after, current)
  )
    return completedRefresh.after;

  if (before.refresh && renewedElsewhere(before, current)) return current;
  if (!before.refresh || !sameCredentials(before, current)) return null;
  if (refreshing && sameCredentials(refreshing.before, before)) return refreshing.promise;

  const attempt: RefreshAttempt = { before, promise: Promise.resolve(null) };
  refreshing = attempt;
  attempt.promise = (async () => {
    try {

      let response: Response;
      try {
        response = await fetch(`${API_BASE}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ refresh_token: before.refresh! }).toString(),
        });
      } catch {
        throw refreshUnavailable(0);
      }

      if (response.status >= 500) throw refreshUnavailable(response.status);
      if (!response.ok) return null;
      const pair = (await response.json()) as { access_token: string; refresh_token?: string };


      const now = credentials();
      if (renewedElsewhere(before, now)) return now;
      if (!sameCredentials(before, now)) return null;
      tokens.save(pair.access_token, pair.refresh_token);
      const after = credentials();
      completedRefresh = { before, after };
      return after;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      return null;
    } finally {
      if (refreshing === attempt) refreshing = null;
    }
  })();

  return attempt.promise;
}





const inFlight = new Map<string, Promise<string | undefined>>();

function dedupeKey(path: string, options: RequestOptions): string | null {
  const { method = "GET", body, signal, headers = {} } = options;
  if (method === "GET" || signal) return null;
  try {
    const content =
      typeof FormData !== "undefined" && body instanceof FormData
        ? [...body.entries()].map(([name, value]) =>
            typeof value === "string"
              ? [name, value]
              : [name, `${value.name}:${value.size}:${value.lastModified}:${value.type}`],
          )
        : body;
    return JSON.stringify([method, path, content, headers, credentials().access]);
  } catch {
    return null;
  }
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const key = dedupeKey(path, options);
  let text: Promise<string | undefined>;
  if (key === null) text = send(path, options);
  else {
    const shared = inFlight.get(key) ?? send(path, options).finally(() => inFlight.delete(key));
    inFlight.set(key, shared);
    text = shared;
  }
  const body = await text;
  return (body ? JSON.parse(body) : undefined) as T;
}


async function send(path: string, options: RequestOptions): Promise<string | undefined> {
  const { method = "GET", body, signal, raw = false, headers: extra = {}, onMeta } = options;

  let startedAt = 0;


  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const initialCredentials = credentials();

  const attempt = async (access: string | null): Promise<Response> => {
    signal?.throwIfAborted();
    const headers: Record<string, string> = {
      ...extra,
      Accept: "application/json",
      ...identityHeaders(access),
    };
    if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";

    startedAt = performance.now();
    return fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      signal,
    });
  };

  let response = await attempt(initialCredentials.access);


  if (response.status === 401 && !raw && initialCredentials.refresh) {
    signal?.throwIfAborted();
    const refreshed = await refreshAccessToken(initialCredentials);
    signal?.throwIfAborted();

    if (refreshed && sameCredentials(refreshed, credentials()))
      response = await attempt(refreshed.access);
  }

  if (!response.ok) throw await toError(response);
  const text = response.status === 204 ? undefined : await response.text();
  if (onMeta) {
    const finishedAt = performance.now();
    try {
      onMeta({
        requestId: response.headers.get("X-Request-Id"),
        perfRecorded: response.headers.get("X-Shuzi-Perf-Record") === "1",
        serverTiming: parseServerTiming(response.headers.get("Server-Timing")),

        bytes: Number(response.headers.get("Content-Length")) || (text?.length ?? 0),
        startedAt,
        finishedAt,
      });
    } catch {

    }
  }
  return text;
}






export async function fetchWithAuth(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const { signal } = init;
  const initial = credentials();
  const send = (access: string | null): Promise<Response> => {
    signal?.throwIfAborted();
    const headers = new Headers(
      init.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    for (const [name, value] of Object.entries(identityHeaders(access))) headers.set(name, value);
    return fetch(input, { ...init, headers });
  };

  let response = await send(initial.access);
  if (response.status === 401 && initial.refresh) {
    signal?.throwIfAborted();
    const refreshed = await refreshAccessToken(initial);
    signal?.throwIfAborted();

    if (refreshed && sameCredentials(refreshed, credentials()))
      response = await send(refreshed.access);
  }
  if (!response.ok) throw await toError(response);
  return response;
}










export async function stream(
  path: string,
  onLine: (line: unknown) => void,
  signal?: AbortSignal,
): Promise<void> {
  const headers: Record<string, string> = {
    Accept: "application/x-ndjson",
    ...identityHeaders(tokens.access),
  };

  const response = await fetch(`${API_BASE}${path}`, { method: "GET", headers, signal });
  if (!response.ok) throw await toError(response);
  if (!response.body) throw new ApiError("INTERNAL", "响应没有可读的流", 500, null);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) onLine(JSON.parse(line));
    }
  }
  if (buffer.trim()) onLine(JSON.parse(buffer));
}











export async function download(path: string, fallbackName: string): Promise<void> {
  const headers = identityHeaders(tokens.access);

  const response = await fetch(`${API_BASE}${path}`, { method: "GET", headers });
  if (!response.ok) throw await toError(response);

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filenameOf(response.headers.get("Content-Disposition")) || fallbackName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function filenameOf(disposition: string | null): string {
  if (!disposition) return "";

  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {

    }
  }
  return /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? "";
}


export const api = {
  request,
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
    request<T>(path, { method: "POST", body, signal }),
  put: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
    request<T>(path, { method: "PUT", body, signal }),
  delete: <T>(path: string, signal?: AbortSignal) => request<T>(path, { method: "DELETE", signal }),
};
