"use client";

import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import type { PreviewHost } from "@/components/semantic-model/trial-query";
import { api } from "@/lib/api";
import { codeApi } from "@/lib/code-repo";
import type { CodeEnvironmentOut } from "@/lib/contracts.gen";
import { coverageKey, coverageStale, type CoverageRun } from "@/lib/row-coverage";
import { rowCoverage } from "@/lib/semantic-model-code";
import { useSpaceIdentity } from "@/lib/space-hooks";


export type RowCoverageState = {
  run: CoverageRun | undefined;
  busy: boolean;
  error: string;
  stale: boolean;

  ready: boolean;
  check: () => Promise<void>;
};









export function useRowCoverage({
  spaceId,
  code,
  host,
}: {
  spaceId: string;

  code: string;
  host: PreviewHost;
}) {
  const { tenant, actor } = useSpaceIdentity();
  const environments = useQuery({
    queryKey: ["code", `${tenant}:${actor}`, spaceId, "environments"],
    queryFn: ({ signal }) =>
      api.get<CodeEnvironmentOut[]>(codeApi(spaceId, "/environments"), signal),
    enabled: !!actor && !!spaceId,
    retry: false,
  });

  const ready = !actor || !spaceId || environments.isFetched || environments.isError;
  const choiceKey = JSON.stringify(
    environments.data?.find((item) => item.name === "production")?.row_policies?.[code] ?? null,
  );
  const choice = useRef(choiceKey);
  choice.current = choiceKey;

  const [runs, setRuns] = useState<Record<string, CoverageRun>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busyViews, setBusyViews] = useState<string[]>([]);

  const rounds = useRef<Record<string, number>>({});

  async function check(view: string) {
    const mine = (rounds.current[view] = (rounds.current[view] ?? 0) + 1);
    const current = () => rounds.current[view] === mine;


    const started = choice.current;
    setBusyViews((list) => (list.includes(view) ? list : [...list, view]));
    setErrors((all) => ({ ...all, [view]: "" }));
    try {
      const saved = await host.prepare();
      if (!saved || !current()) return;
      const result = await rowCoverage(spaceId, saved.change, code, view);
      if (!current()) return;
      setRuns((all) => ({ ...all, [view]: { key: coverageKey(saved.key, started), result } }));
    } catch (cause) {

      if (current())
        setErrors((all) => ({
          ...all,
          [view]: cause instanceof Error ? cause.message : String(cause),
        }));
    } finally {
      if (current()) setBusyViews((list) => list.filter((name) => name !== view));
    }
  }

  const of = (view: string): RowCoverageState => ({
    run: runs[view],
    busy: busyViews.includes(view),
    error: errors[view] ?? "",
    stale: coverageStale(runs[view], host, choiceKey),
    ready,
    check: () => check(view),
  });
  return { of };
}

export type RowCoverageHandle = ReturnType<typeof useRowCoverage>;
