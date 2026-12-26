
import { request, type ResponseMeta } from "@/lib/api";

export type Backend = {
  get<T>(path: string, signal?: AbortSignal): Promise<T>;

  send<T>(
    method: "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    onMeta?: (meta: ResponseMeta) => void,

    headers?: Record<string, string>,
  ): Promise<T>;
};

export const hostBackend: Backend = {
  get: (path, signal) => request(path, { signal }),
  send: (method, path, body, onMeta, headers) => request(path, { method, body, onMeta, headers }),
};
