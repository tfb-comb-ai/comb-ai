
import type { Backend } from "../backend";
import { register as context } from "./context";
import { register as dashboards } from "./dashboards";
import { register as explores } from "./explores";
import { register as query } from "./query";
import { register as saved } from "./saved";
import { createSession, type AdapterContext } from "./session";

export type { AdapterContext } from "./session";

export function installHandlers(backend: Backend, ctx: () => AdapterContext): () => void {
  const session = createSession(backend, ctx);
  const off = [context, explores, query, saved, dashboards].flatMap((register) =>
    register(session),
  );
  return () => {
    for (const f of off) f();
    session.queries.clear();
  };
}










let holders = 0;
let latest: AdapterContext | null = null;
let uninstallShared: (() => void) | null = null;

function acquire(backend: Backend, ctx: AdapterContext, takeOver: boolean): () => void {
  if (takeOver || holders === 0) latest = ctx;
  if (holders++ === 0) uninstallShared = installHandlers(backend, () => latest!);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--holders > 0) return;
    uninstallShared?.();
    uninstallShared = null;
    latest = null;
  };
}

export function acquireHandlers(backend: Backend, ctx: AdapterContext): () => void {
  return acquire(backend, ctx, true);
}






export function acquirePassiveHandlers(backend: Backend, fallback: AdapterContext): () => void {
  return acquire(backend, fallback, false);
}


export function updateHandlerContext(ctx: AdapterContext): void {
  if (holders > 0) latest = ctx;
}
