import { API_BASE, fetchWithAuth, tokens } from "@/lib/api";













export const OFFICE_CACHE = "shuzi-office-files-v1";
const MAX_FILES = 24;
const MAX_BYTES = 64 * 1024 * 1024;

export type Progress = (loaded: number, total: number) => void;


function owner(): string | null {
  try {
    const access = tokens.access;
    if (!access) return null;
    const body = access.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(body)) as { sub?: string; tenant_id?: string };
    return claims.sub ? `${claims.tenant_id ?? ""}/${claims.sub}` : null;
  } catch {
    return null;
  }
}

const keyOf = (who: string, fileId: string, sha: string) =>
  `${location.origin}/__office-cache__/${encodeURIComponent(who)}/${fileId}/${sha}`;

const open = () =>
  typeof caches === "undefined"
    ? Promise.resolve(null)
    : caches.open(OFFICE_CACHE).catch(() => null);

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}


export async function rememberOfficeFile(
  fileId: string,
  sha: string | null | undefined,
  bytes: Uint8Array,
): Promise<void> {
  const who = owner();
  if (!who || !sha || bytes.byteLength > MAX_BYTES) return;
  try {
    if ((await sha256Hex(bytes)) !== sha) return;
    const cache = await open();
    if (!cache) return;
    await cache.put(keyOf(who, fileId, sha), new Response(bytes as BodyInit));

    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_FILES))) await cache.delete(old);
  } catch {

  }
}

async function cached(who: string, fileId: string, sha: string): Promise<Uint8Array | null> {
  try {
    const hit = await (await open())?.match(keyOf(who, fileId, sha));
    return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

async function download(
  fileId: string,
  version: number,
  size: number,
  progress: Progress,
): Promise<Uint8Array> {
  const response = await fetchWithAuth(
    `${API_BASE}/assistant/files/${fileId}/versions/${version}/file`,
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length")) || size;
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  progress(0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.byteLength;
    progress(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

type Job = { promise: Promise<Uint8Array>; listeners: Set<Progress>; last: [number, number] };
const inflight = new Map<string, Job>();





export function loadOfficeFile(
  fileId: string,
  version: number,
  opts: {
    sha?: string | null;
    size?: number;
    signal?: AbortSignal;
    onProgress?: Progress;
  } = {},
): Promise<Uint8Array> {
  const { sha, signal, onProgress } = opts;
  const who = owner();
  const id = `${who}/${fileId}/${sha ?? `v${version}`}`;
  let job = inflight.get(id);
  if (!job) {
    const fresh: Job = {
      promise: Promise.resolve(new Uint8Array()),
      listeners: new Set(),
      last: [0, 0],
    };
    fresh.promise = (async () => {
      if (who && sha) {
        const hit = await cached(who, fileId, sha);
        if (hit) return hit;
      }
      const bytes = await download(fileId, version, opts.size ?? 0, (loaded, total) => {
        fresh.last = [loaded, total];
        for (const listener of fresh.listeners) listener(loaded, total);
      });
      if (sha) void rememberOfficeFile(fileId, sha, bytes);
      return bytes;
    })().finally(() => inflight.delete(id));
    job = fresh;
    inflight.set(id, job);
  }
  const current = job;
  if (onProgress) {
    current.listeners.add(onProgress);
    if (current.last[1]) onProgress(...current.last);
  }
  const done = current.promise.finally(() => {
    if (onProgress) current.listeners.delete(onProgress);
  });
  if (!signal) return done;
  return new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    done.then(resolve, reject);
  });
}
