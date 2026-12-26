"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { codeApi } from "@/lib/code-repo";
import type {
  CodeChangeDetail,
  CodeImpact,
  CodePreviewBuild,
  CodeReferences,
  CodeResource,
  CodeResourceRef,
} from "@/lib/contracts.gen";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.${key}`, params);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const kindLabel = (kind: string) => t(`resourceKind.${kind}`);
const encode = (value: string) => encodeURIComponent(value);

function RefList({ items, empty }: { items: CodeResourceRef[]; empty: string }) {
  if (!items.length) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((item) => (
        <Badge key={`${item.kind}/${item.code}`} variant="outline" title={item.code}>
          {kindLabel(item.kind)} · {item.name}
        </Badge>
      ))}
    </span>
  );
}


export function ImpactSummary({
  spaceId,
  queryKey,
  change,
}: {
  spaceId: string;
  queryKey: readonly unknown[];
  change: CodeChangeDetail;
}) {
  const impact = useQuery({
    queryKey: [
      ...queryKey,
      "impact",
      change.id,
      change.head,
      change.pending_files,
      change.updated_at,
    ],
    queryFn: ({ signal }) =>
      api.get<CodeImpact>(codeApi(spaceId, `/changes/${change.id}/impact`), signal),
  });
  if (!impact.data || (!impact.data.changed.length && !impact.data.affected.length)) return null;
  return (
    <section
      aria-label={t("impact.title")}
      className="mt-3 space-y-1.5 rounded-md border p-2 text-xs"
    >
      <p className="font-medium">{t("impact.title")}</p>
      <div>
        <span className="text-muted-foreground">{t("impact.changed")}：</span>
        <RefList items={impact.data.changed} empty="—" />
      </div>
      <div>
        <span className="text-muted-foreground">{t("impact.affected")}：</span>
        <RefList items={impact.data.affected} empty={t("impact.none")} />
      </div>
    </section>
  );
}

const BUSY = new Set(["queued", "running"]);


function PreviewBuild({
  spaceId,
  queryKey,
  change,
  dataset,
}: {
  spaceId: string;
  queryKey: readonly unknown[];
  change: CodeChangeDetail;
  dataset: string;
}) {
  const client = useQueryClient();
  const key = [...queryKey, "preview-builds", change.id];
  const builds = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api.get<CodePreviewBuild[]>(codeApi(spaceId, `/changes/${change.id}/preview/builds`), signal),
    refetchInterval: (query) =>
      query.state.data?.some((item) => BUSY.has(item.status)) ? 2000 : false,
  });
  const [busy, setBusy] = useState(false);
  const latest = builds.data?.find((item) => item.dataset === dataset);
  const status = !latest
    ? null
    : latest.usable
      ? "usable"
      : latest.status === "success"
        ? "discarded"
        : latest.status;
  async function start() {
    setBusy(true);
    try {
      await api.post(
        codeApi(spaceId, `/changes/${change.id}/preview/datasets/${encode(dataset)}/build`),
      );
      toast.success(t("previewBuild.started"));
      await client.invalidateQueries({ queryKey: key });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Button
          size="xs"
          variant="outline"
          disabled={busy || (!!latest && BUSY.has(latest.status))}
          onClick={() => void start()}
        >
          {t("previewBuild.action")}
        </Button>
        {status && (
          <Badge
            variant={status === "failed" ? "destructive" : "secondary"}
            title={latest?.error || undefined}
          >
            {t(`previewBuild.status.${status}`)}
          </Badge>
        )}
      </div>
      <p className="text-muted-foreground">{t("previewBuild.hint")}</p>
      {status === "failed" && latest?.error && (
        <p role="alert" className="text-destructive break-words">
          {latest.error}
        </p>
      )}
    </div>
  );
}


export function ResourcesTab({
  spaceId,
  queryKey,
  change,
  canEdit,
}: {
  spaceId: string;
  queryKey: readonly unknown[];
  change: CodeChangeDetail | null;
  canEdit: boolean;
}) {
  const client = useQueryClient();
  const base = change ? `/changes/${change.id}/resources` : "/resources";
  const list = useQuery({
    queryKey: [...queryKey, "resources", change?.id ?? "main", change?.head, change?.updated_at],
    queryFn: ({ signal }) => api.get<CodeResource[]>(codeApi(spaceId, base), signal),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<CodeResource | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const refs = useQuery({
    queryKey: [...queryKey, "references", change?.id ?? "main", open, change?.updated_at],
    enabled: !!open,
    queryFn: ({ signal }) =>
      api.get<CodeReferences>(codeApi(spaceId, `${base}/${open}/references`), signal),
  });

  async function rename() {
    if (!change || !renaming) return;
    setBusy(true);
    try {
      await api.post(
        codeApi(
          spaceId,
          `/changes/${change.id}/resources/${renaming.kind}/${encode(renaming.code)}/rename`,
        ),
        { to: target.trim() },
      );
      toast.success(t("rename.done", { code: target.trim() }));
      setRenaming(null);
      setOpen(null);
      await client.invalidateQueries({ queryKey: [...queryKey] });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  if (list.isPending) return <p role="status">{t("loading")}</p>;
  const items = list.data ?? [];
  if (!items.length) return <p className="text-muted-foreground">{t("rename.empty")}</p>;
  return (
    <>
      <ul className="space-y-1">
        {items.map((item) => {
          const key = `${item.kind}/${encode(item.code)}`;
          const expanded = open === key;
          return (
            <li key={key} className="rounded-sm border">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : key)}
                className="hover:bg-muted flex w-full items-center gap-2 px-2 py-1 text-left"
              >
                <Badge variant="secondary" className="shrink-0">
                  {kindLabel(item.kind)}
                </Badge>
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <code className="text-muted-foreground shrink-0 text-xs">{item.code}</code>
              </button>
              {expanded && (
                <div className="space-y-1.5 border-t px-2 py-1.5 text-xs">
                  {refs.data ? (
                    <>
                      <div>
                        <span className="text-muted-foreground">{t("references.uses")}：</span>
                        <RefList items={refs.data.uses} empty={t("impact.none")} />
                      </div>
                      <div>
                        <span className="text-muted-foreground">{t("references.usedBy")}：</span>
                        <RefList items={refs.data.used_by} empty={t("impact.none")} />
                      </div>
                    </>
                  ) : (
                    <p role="status">{t("loading")}</p>
                  )}
                  {canEdit && change && item.kind === "dataset" && (
                    <PreviewBuild
                      spaceId={spaceId}
                      queryKey={queryKey}
                      change={change}
                      dataset={item.code}
                    />
                  )}
                  {canEdit && change && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setRenaming(item);
                        setTarget(item.code);
                      }}
                    >
                      {t("rename.action")}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {renaming && (
        <Dialog open onOpenChange={(value) => !value && setRenaming(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("rename.title", { name: renaming.name })}</DialogTitle>
            </DialogHeader>
            <div className="space-y-2 text-sm">
              <Label htmlFor="code-rename">{t("rename.to")}</Label>
              <Input
                id="code-rename"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
                spellCheck={false}
                className="font-mono"
              />
              <p className="text-muted-foreground text-xs">
                {t(renaming.kind === "dataset" ? "rename.datasetHint" : "rename.hint")}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRenaming(null)}>
                {t("cancel")}
              </Button>
              <Button
                disabled={busy || !target.trim() || target.trim() === renaming.code}
                onClick={() => void rename()}
              >
                {t("rename.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
