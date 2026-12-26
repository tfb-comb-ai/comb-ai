"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Inbox } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { translate } from "@/i18n/runtime";
import { confirmDialog } from "@/lib/confirm";
import type { FactoryImportSeedOut, FactorySeedRef } from "@/lib/contracts.gen";
import { applySeeds, discardSeeds, importSeeds } from "@/lib/factory-migration";
import { useWhoAmI } from "@/lib/hooks";
import { useSingleFlight } from "@/lib/single-flight";

export const pendingSeedsKey = (spaceId: string) => ["factory-seeds", spaceId];






export function PendingImports({ spaceId, onChanged }: { spaceId: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const cache = useQueryClient();
  const admin = useWhoAmI().data?.role === "admin";
  const seeds = useQuery({
    queryKey: pendingSeedsKey(spaceId),
    queryFn: ({ signal }) => importSeeds(spaceId, undefined, signal),
    refetchInterval: (query) =>
      query.state.data?.some((s) => s.status === "running") ? 3000 : false,
  });
  const groups = new Map<string, FactoryImportSeedOut[]>();
  for (const seed of seeds.data ?? []) {
    const key = `${seed.kind}:${seed.code}`;
    groups.set(key, [...(groups.get(key) ?? []), seed]);
  }
  const done = () => {
    void cache.invalidateQueries({ queryKey: pendingSeedsKey(spaceId) });
    onChanged();
  };
  const apply = useMutation({
    mutationFn: (ref: FactorySeedRef) => applySeeds(spaceId, ref),
    onSuccess: () => {
      toast.success(translate("host:m_199608b309d6"));
      done();
    },
    onError: (e) => toast.error(e.message),
  });
  const discard = useMutation({
    mutationFn: (ref: FactorySeedRef) => discardSeeds(spaceId, ref),
    onSuccess: done,
    onError: (e) => toast.error(e.message),
  });

  const once = useSingleFlight();
  if (!groups.size) return null;
  const busy = apply.isPending || discard.isPending;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Inbox /> {translate("host:m_71c6836ece2d", { v0: groups.size })}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{translate("host:m_7d9e55ee4a7e")}</DialogTitle>
            <DialogDescription>{translate("host:m_33cc711cf55c")}</DialogDescription>
          </DialogHeader>
          <ul className="flex max-h-96 flex-col gap-3 overflow-y-auto">
            {[...groups.values()].map((rows) => {
              const [first] = rows;
              const ref = { kind: first!.kind, code: first!.code };
              const running = rows.some((s) => s.status === "running");
              const usable = rows.every((s) => s.applicable);
              return (
                <li key={`${ref.kind}:${ref.code}`} className="rounded-md border p-2 text-sm">
                  <div className="flex min-w-0 items-center gap-2">

                    <span className="min-w-0 flex-1 truncate" title={ref.code}>
                      {first!.name || ref.code}
                    </span>


                    <span
                      title={
                        !usable
                          ? rows.find((s) => !s.applicable)?.note
                          : admin
                            ? undefined
                            : translate("host:m_8eb954d85505")
                      }
                    >
                      <Button
                        size="sm"
                        disabled={!admin || !usable || busy}
                        onClick={() =>
                          void once(() => apply.mutateAsync(ref).catch(() => undefined))
                        }
                      >
                        {translate("host:m_63c73c4730f4")}
                      </Button>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={running || busy}
                      onClick={async () => {
                        const ok = await confirmDialog({
                          title: translate("host:m_b16f71b55691"),
                          description: translate("host:m_5d63953aeac3"),
                          confirmLabel: translate("host:m_b16f71b55691"),
                          destructive: true,
                        });
                        if (ok) await once(() => discard.mutateAsync(ref).catch(() => undefined));
                      }}
                    >
                      {translate("host:m_b16f71b55691")}
                    </Button>
                  </div>
                  <ul className="text-muted-foreground mt-1 text-xs">
                    {rows.map((seed) => (
                      <li
                        key={seed.table_id}
                        className="flex gap-2 py-0.5 [overflow-wrap:anywhere]"
                      >
                        {seed.table_id ? (
                          <span className="max-w-[40%] min-w-0 truncate" title={seed.table_id}>
                            {seed.table_name || seed.table_id}
                          </span>
                        ) : null}
                        <span className="shrink-0">
                          {translate("host:m_df4fb2cfbf79", { v0: seed.rows })}
                        </span>
                        <span>
                          {seed.status === "running" ? translate("host:m_774bf0e479d3") : seed.note}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
