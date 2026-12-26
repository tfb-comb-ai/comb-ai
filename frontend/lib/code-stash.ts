









import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { api, ApiError } from "./api";
import type { StashKind } from "./code-apply";
import { codeApi } from "./code-repo";
import { useSpaceIdentity } from "./space-hooks";
import type { CodeResourceDocument, CodeStash } from "./contracts.gen";

export const STASH_DELAY_MS = 1500;

const stashPath = (spaceId: string, kind: string, code: string) =>
  codeApi(spaceId, `/stash/${encodeURIComponent(kind)}/${encodeURIComponent(code)}`);

export const getStash = (spaceId: string, kind: string, code: string, signal?: AbortSignal) =>
  api.get<CodeStash | null>(stashPath(spaceId, kind, code), signal);

export const putStash = (
  spaceId: string,
  kind: string,
  code: string,
  body: { definition: unknown; base: Record<string, string>; expected_revision: number | null },
) => api.put<CodeStash>(stashPath(spaceId, kind, code), body);

export const deleteStash = (spaceId: string, kind: string, code: string) =>
  api.delete(stashPath(spaceId, kind, code));


export const STASH_PREVIEW = "stash";


export const stashSynced = (status: StashStatus) =>
  status.kind === "saved" || status.kind === "idle";









export async function syncStashForPreview(
  writer: StashWriter,
  definition: unknown,
  base: Record<string, string>,
  unchanged: boolean,
  readServer: () => Promise<CodeStash | null>,
): Promise<boolean> {
  if (unchanged && writer.status.kind === "idle") {
    const mine = await readServer().catch(() => undefined);
    if (mine === null) return true;
  }
  writer.schedule(definition, base, true);
  await writer.flush();
  return stashSynced(writer.status);
}


export const stashPreviewKey = (status: StashStatus) =>
  `${STASH_PREVIEW}\n${status.kind === "saved" ? status.at : ""}`;

export type StashStatus =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  | { kind: "offline"; message: string }
  | { kind: "conflict"; theirs: CodeStash | null };

type Put = (body: {
  definition: unknown;
  base: Record<string, string>;
  expected_revision: number | null;
}) => Promise<CodeStash>;

export class StashWriter {
  status: StashStatus = { kind: "idle" };
  private revision: number | null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest: { definition: unknown; base: Record<string, string> } | null = null;
  private running: Promise<void> | null = null;
  private listeners = new Set<() => void>();

  private written: string | null = null;

  touched = false;

  constructor(
    private put: Put,
    existing:
      | (Pick<CodeStash, "revision" | "updated_at"> &
          Partial<Pick<CodeStash, "definition" | "base">>)
      | null,
    private delay = STASH_DELAY_MS,
  ) {
    this.revision = existing?.revision ?? null;

    if (existing?.definition !== undefined)
      this.written = contentKey(existing.definition, existing.base);
    if (existing) this.status = { kind: "saved", at: existing.updated_at };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(status: StashStatus) {
    this.status = status;
    for (const listener of this.listeners) listener();
  }





  schedule(definition: unknown, base: Record<string, string>, force = false) {
    if (this.status.kind === "conflict") return;
    this.touched = true;
    const text = contentKey(definition, base);
    if (!force && text === this.written && !this.latest && this.status.kind === "saved") return;
    this.latest = { definition, base };
    if (this.timer) clearTimeout(this.timer);
    this.set({ kind: "pending" });
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }


  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;

    while (this.running) await this.running;
    const body = this.latest;
    if (!body || this.status.kind === "conflict") return;
    this.latest = null;
    this.set({ kind: "saving" });
    this.running = (async () => {
      try {
        const saved = await this.put({ ...body, expected_revision: this.revision });
        this.revision = saved.revision;
        this.written = contentKey(body.definition, body.base);

        if (this.latest) this.set({ kind: "pending" });
        else this.set({ kind: "saved", at: saved.updated_at });
      } catch (error) {
        if (error instanceof ApiError && error.code === "STASH_CONFLICT") {
          const theirs = ((error.params ?? {}) as { stash?: CodeStash | null }).stash ?? null;
          this.latest = null;
          this.set({ kind: "conflict", theirs });
        } else {
          this.latest = this.latest ?? body;
          this.set({
            kind: "offline",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        this.running = null;
      }
    })();
    await this.running;
    if (this.latest && this.status.kind === "pending") await this.flush();
  }


  async overwrite(definition: unknown, base: Record<string, string>) {
    if (this.status.kind !== "conflict") return;
    this.revision = this.status.theirs?.revision ?? null;
    this.set({ kind: "pending" });
    this.latest = { definition, base };
    await this.flush();
  }


  adopt(theirs: CodeStash) {
    this.revision = theirs.revision;
    this.latest = null;
    this.written = null;
    this.set({ kind: "saved", at: theirs.updated_at });
  }


  reset() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.latest = null;
    this.revision = null;
    this.written = null;
    this.touched = false;
    this.set({ kind: "idle" });
  }
}












export function useStash(
  spaceId: string,
  code: string,
  enabled: boolean,
  kind: StashKind = "model",
  differs?: ((definition: unknown) => boolean) | null,
) {
  const key = `${spaceId}\n${kind}\n${code}`;
  const [loaded, setLoaded] = useState<{ key: string; stash: CodeStash | null } | null>(null);

  const have = loaded?.key === key;
  useEffect(() => {
    if (!enabled || !spaceId || have) return;
    const controller = new AbortController();
    getStash(spaceId, kind, code, controller.signal)
      .then((stash) => setLoaded({ key, stash }))
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ key, stash: null });
      });
    return () => controller.abort();
  }, [spaceId, code, enabled, kind, key, have]);
  const current = have ? loaded : null;
  const writer = useMemo(
    () =>
      current
        ? new StashWriter((body) => putStash(spaceId, kind, code, body), current.stash)
        : null,

    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current],
  );
  useEffect(() => () => void writer?.flush(), [writer]);
  const status = useSyncExternalStore(
    writer?.subscribe ?? noopSubscribe,
    () => writer?.status ?? IDLE,
    () => IDLE,
  );
  const [settledKey, setSettledKey] = useState<string | null>(null);
  const settled = settledKey === key;
  const differ = current && differs ? !!current.stash && differs(current.stash.definition) : null;
  useEffect(() => {
    if (differ === false && !settled) setSettledKey(key);
  }, [differ, settled, key]);
  return {
    loaded: !!current,
    stash: current?.stash ?? null,
    writer,
    status,

    ask: enabled && !settled && differ === true,
    settle: () => setSettledKey(key),
  };
}

const IDLE: StashStatus = { kind: "idle" };
const noopSubscribe = () => () => {};






export function useAdoptDraft(args: {
  spaceId: string;
  kind: StashKind;
  code: string;
  enabled: boolean;
  refresh: () => unknown;
}) {
  const { spaceId, kind, code, enabled, refresh } = args;
  const tried = useRef(false);
  useEffect(() => {
    if (!enabled || tried.current || !spaceId) return;
    tried.current = true;
    void api
      .post<CodeStash | null>(`${stashPath(spaceId, kind, code)}/from-draft`, {})
      .then((moved) => moved && refresh())
      .catch(() => undefined);
  }, [enabled, spaceId, kind, code, refresh]);
}


function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}

const contentKey = (definition: unknown, base: unknown) =>
  JSON.stringify(canonical({ definition, base }));


export const sameDefinition = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));






export function useNewFromStash(
  spaceId: string,
  kind: StashKind,
  code: string,
  live: CodeResourceDocument | null | undefined,
  enabled: boolean,
): CodeResourceDocument | null | undefined {
  const [found, setFound] = useState<{ key: string; stash: CodeStash | null } | null>(null);
  const key = `${spaceId}:${kind}:${code}`;
  const wanted = enabled && live === null && !!spaceId && !!code;
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    getStash(spaceId, kind, code, controller.signal)
      .then((stash) => setFound({ key, stash }))
      .catch(() => setFound({ key, stash: null }));
    return () => controller.abort();
  }, [wanted, spaceId, kind, code, key]);

  const fresh = useMemo(() => {
    if (found?.key !== key) return undefined;
    const definition = found.stash?.definition as Record<string, unknown> | undefined;
    if (!definition) return null;
    return {
      kind,
      code,
      name: typeof definition.name === "string" && definition.name ? definition.name : code,
      directory: code,
      definition: definition as CodeResourceDocument["definition"],
      files: {},
      issues: [],
    } as CodeResourceDocument;
  }, [found, key, kind, code]);
  return wanted ? fresh : live;
}





export function useNewInStash(spaceId: string, enabled: boolean) {
  const { tenant, actor } = useSpaceIdentity();
  return useQuery({

    queryKey: ["code", `${tenant}:${actor}`, spaceId, "stash-new"],
    queryFn: ({ signal }) => api.get<CodeStash[]>(codeApi(spaceId, "/stash"), signal),
    enabled: enabled && !!spaceId,
    select: (list) => list.filter((s) => Object.keys(s.base ?? {}).length === 0),
    retry: false,
  });
}
