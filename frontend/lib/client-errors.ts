







import { api, ApiError } from "@/lib/api";

const LIMIT = 10;
const IGNORED = [/ResizeObserver loop/i, /^Script error\.?$/i];
const seen = new Set<string>();

export interface ClientErrorBody {
  kind: string;
  message: string;
  stack: string;
  page: string;
}


export function clientErrorBody(
  error: unknown,
  kind: string,
  pathname: string,
  reported: Set<string>,
): ClientErrorBody | null {
  if (error instanceof ApiError) return null;
  if (error instanceof DOMException && error.name === "AbortError") return null;
  const message = (
    error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "")
  ).slice(0, 2000);
  if (!message || IGNORED.some((re) => re.test(message))) return null;
  if (reported.size >= LIMIT || reported.has(message)) return null;
  reported.add(message);
  return {
    kind,
    message,
    stack: (error instanceof Error ? (error.stack ?? "") : "").slice(0, 8000),
    page: pathname.split("?")[0].slice(0, 500),
  };
}

export function reportClientError(error: unknown, kind = "error"): void {
  if (typeof window === "undefined") return;
  const body = clientErrorBody(error, kind, window.location.pathname, seen);
  if (body) api.post("/client-errors", body).catch(() => undefined);
}

let installed = false;

export function installClientErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => reportClientError(event.error ?? event.message));
  window.addEventListener("unhandledrejection", (event) =>
    reportClientError(event.reason, "unhandledrejection"),
  );
}
