"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { invalidateSpaceReports, useCodeChange } from "@/lib/code-change";
import type { ChangeRef, CurrentChange } from "../api/handlers/session";



export function useCurrentChange(): CurrentChange {
  const change = useCodeChange();
  const client = useQueryClient();
  const latest = useRef(change);
  latest.current = change;

  const created = useRef<ChangeRef | null>(null);
  const pending = useRef<Promise<ChangeRef> | null>(null);
  const selected = change.current?.id;
  useEffect(() => {
    created.current = null;
  }, [selected]);
  return useMemo(() => {
    const current = (): ChangeRef | null => {
      const chosen = latest.current.current;
      return chosen ? { id: chosen.id, title: chosen.title } : created.current;
    };
    return {
      current,
      apply: () => latest.current.apply,
      changed: () => void invalidateSpaceReports(client, latest.current.spaceId),
      ensure: (title) => {
        const hit = current();
        if (hit) return Promise.resolve(hit);
        return (pending.current ??= latest.current
          .create(title)
          .then((made) => (created.current = { id: made.id, title: made.title }))
          .finally(() => {
            pending.current = null;
          }));
      },
    };
  }, [client]);
}
