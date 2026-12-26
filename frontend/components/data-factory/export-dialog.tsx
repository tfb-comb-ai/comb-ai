"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Folder } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { codeApi } from "@/lib/code-repo";
import type {
  CodeDeploymentSummary,
  CodeEnvironmentOut,
  FactoryExportItem,
  FactoryExportResource,
} from "@/lib/contracts.gen";
import {
  exportData,
  exportResources,
  exportTableKey,
  exportTables,
  packageTree,
  treeKeys,
  type ExportData,
  type PackageNode,
} from "@/lib/factory-migration";
import { formatInstant } from "@/lib/format";
import { cn } from "@/lib/utils";

type Labels = Record<string, string>;
type DataMode = "all" | "none" | "custom";

const resourceKey = (r: { kind: string; id: string }) => `${r.kind}:${r.id}`;







export function ExportWizard({
  spaceId,
  open,
  onOpenChange,
  initial,
  labels,
  onExport,
  only,
}: {
  spaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;

  initial: Set<string>;
  labels: Labels;

  only?: (resource: FactoryExportResource) => boolean;

  onExport: (
    items: FactoryExportItem[],
    deploymentId: string | undefined,
    data: ExportData,

    picked: FactoryExportResource[],
  ) => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [chosen, setChosen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [mode, setMode] = useState<DataMode>("all");
  const [kept, setKept] = useState<Set<string> | null>(null);
  const close = (next: boolean) => {
    if (!next) {
      setStep(1);
      setChosen(null);
      setPicked(null);
      setMode("all");
      setKept(null);
    }
    onOpenChange(next);
  };

  const versions = useQuery({
    queryKey: ["factory-export-versions", spaceId],
    enabled: open,
    queryFn: async ({ signal }) => {
      const [environments, deployments] = await Promise.all([
        api.get<CodeEnvironmentOut[]>(codeApi(spaceId, "/environments"), signal),
        api.get<CodeDeploymentSummary[]>(
          codeApi(spaceId, "/environments/production/deployments"),
          signal,
        ),
      ]);
      return { live: environments[0]?.deployment?.id ?? null, deployments };
    },
  });
  const live = versions.data?.live ?? null;
  const published = (versions.data?.deployments ?? []).filter((d) => d.status === "succeeded");
  const latest = versions.data?.deployments[0];
  const selected = chosen ?? live ?? published[0]?.id ?? "";
  const deploymentId = selected && selected !== live ? selected : undefined;

  const resources = useQuery({
    queryKey: ["factory-export-resources", spaceId, deploymentId ?? null],
    enabled: open && !!selected,
    queryFn: ({ signal }) => exportResources(spaceId, deploymentId, signal),
  });
  const available = (resources.data ?? []).filter((r) => !only || only(r));
  const keys = new Set(available.map(resourceKey));
  const chosenKeys = picked ?? new Set([...initial].filter((key) => keys.has(key)));
  const items = available
    .filter((r) => chosenKeys.has(resourceKey(r)))
    .map((r) => ({ kind: r.kind, id: r.id }));

  const tables = useQuery({
    queryKey: ["factory-export-tables", spaceId, deploymentId ?? null, items.map(resourceKey)],
    enabled: open && step === 2 && items.length > 0,
    queryFn: () => exportTables(spaceId, items, deploymentId),
  });
  const rows = tables.data ?? [];
  const keptKeys = kept ?? new Set(rows.map(exportTableKey));

  const toggle = (toggled: string[], on: boolean) => {
    const next = new Set(chosenKeys);
    for (const key of toggled) {
      if (on) next.add(key);
      else next.delete(key);
    }
    setPicked(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{translate("host:m_d2fcdde81f06")}</DialogTitle>
          <DialogDescription>
            {step === 1 ? translate("host:m_365ddcb3af12") : translate("host:m_60c118b44d2e")}
          </DialogDescription>
        </DialogHeader>
        {step === 1 ? (
          <div className="flex min-h-0 flex-col gap-3">
            {latest && latest.status !== "succeeded" ? (
              <Alert>
                <AlertDescription>
                  {latest.status === "failed"
                    ? translate("host:m_4858b4be4daa")
                    : translate("host:m_3fc9c7b316c6")}
                </AlertDescription>
              </Alert>
            ) : null}
            <p className="text-sm font-medium">{translate("host:m_55a462cc60f0")}</p>
            {versions.isSuccess && !published.length ? (
              <p className="text-muted-foreground text-sm">{translate("host:m_9de235516d90")}</p>
            ) : null}
            <RadioGroup
              value={selected}
              onValueChange={(value) => {
                setChosen(value);
                setPicked(null);
              }}
              className="max-h-32 gap-1 overflow-y-auto"
            >
              {published.map((d) => (
                <label
                  key={d.id}
                  className="hover:bg-muted/60 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm"
                >
                  <RadioGroupItem value={d.id} />
                  <span className="min-w-0 flex-1 truncate">
                    {translate("host:m_84bdaa01c499", {
                      v0: formatInstant(d.finished_at ?? d.created_at),
                      v1: String(d.commit).slice(0, 7),
                    })}
                  </span>
                  {d.id === live ? (
                    <Badge variant="secondary">{translate("host:m_ea0a4b5a42da")}</Badge>
                  ) : null}
                </label>
              ))}
            </RadioGroup>
            <div className="flex flex-wrap items-baseline gap-2 text-sm font-medium">
              {translate("host:m_13da9cbf0a49")}
              <span className="text-muted-foreground text-xs font-normal">
                {translate("host:m_7ecf1cde6486")} {items.length} {translate("host:m_49ccde43a154")}{" "}
                · {translate("host:m_91feb57672c6")}
              </span>
            </div>
            {resources.isSuccess && !available.length ? (
              <p className="text-muted-foreground text-sm">{translate("host:m_f0a64c957f03")}</p>
            ) : (
              <ul
                role="tree"
                aria-label={translate("host:m_13da9cbf0a49")}
                className="max-h-72 overflow-y-auto rounded-md border p-1"
              >
                {packageTree(available).map((node) => (
                  <ExportRow
                    key={node.key}
                    node={node}
                    depth={0}
                    picked={chosenKeys}
                    labels={labels}
                    onToggle={toggle}
                  />
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-col gap-3 text-sm">
            <RadioGroup
              value={mode}
              onValueChange={(value) => setMode(value as DataMode)}
              className="gap-2"
            >
              {(
                [
                  ["all", "host:m_714fdad34697", "host:m_573c8ea5f8a2"],
                  ["none", "host:m_a235196b4359", "host:m_985c45caa0af"],
                  ["custom", "host:m_4eafa9e925b3", "host:m_26b658106e7d"],
                ] as const
              ).map(([value, label, hint]) => (
                <label key={value} className="flex cursor-pointer items-start gap-2">
                  <RadioGroupItem value={value} className="mt-0.5" />
                  <span className="flex flex-col">
                    {translate(label)}
                    <span className="text-muted-foreground text-xs">{translate(hint)}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
            {tables.isSuccess && !rows.length ? (
              <p className="text-muted-foreground text-xs">{translate("host:m_54291413e19d")}</p>
            ) : null}
            {mode !== "none" && rows.length ? (
              <ul
                aria-label={translate("host:m_60c118b44d2e")}
                className="max-h-64 overflow-y-auto rounded-md border p-1"
              >
                {rows.map((t) => {
                  const key = exportTableKey(t);
                  return (
                    <li key={key} className="flex min-w-0 items-center gap-2 px-1 py-1">
                      {mode === "custom" ? (
                        <Checkbox
                          aria-label={`${t.name} ${t.table_name || t.table_id}`}
                          checked={keptKeys.has(key)}
                          onCheckedChange={(on) => {
                            const next = new Set(keptKeys);
                            if (on === true) next.add(key);
                            else next.delete(key);
                            setKept(next);
                          }}
                        />
                      ) : null}
                      <span className="min-w-0 flex-1 truncate">
                        {t.name}
                        {t.table_id ? (
                          <span className="text-muted-foreground">
                            {" "}
                            / {t.table_name || t.table_id}
                          </span>
                        ) : null}
                      </span>
                      <span className="text-muted-foreground shrink-0 text-xs">
                        {translate("host:m_df4fb2cfbf79", { v0: t.rows })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        )}
        <DialogFooter>
          {step === 1 ? (
            <>
              <Button variant="outline" onClick={() => close(false)}>
                {translate("host:m_2cd0f3be8738")}
              </Button>
              <Button disabled={!selected || !items.length} onClick={() => setStep(2)}>
                {translate("host:m_acfc4e74a650")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep(1)}>
                {translate("host:m_da336fdc0dbd")}
              </Button>
              <Button
                disabled={!items.length || tables.isPending}
                onClick={() => {
                  onExport(
                    items,
                    deploymentId,
                    exportData(mode, rows, keptKeys),
                    available.filter((r) => chosenKeys.has(resourceKey(r))),
                  );
                  close(false);
                }}
              >
                {translate("host:m_76420433f22d")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExportRow({
  node,
  depth,
  picked,
  labels,
  onToggle,
}: {
  node: PackageNode<FactoryExportResource>;
  depth: number;
  picked: Set<string>;
  labels: Labels;
  onToggle: (keys: string[], on: boolean) => void;
}) {
  const [open, setOpen] = useState(true);
  const keys = treeKeys(node, resourceKey);
  const all = keys.every((key) => picked.has(key));
  const some = keys.some((key) => picked.has(key));
  const resource = node.resource;
  return (
    <li role="treeitem" aria-expanded={resource ? undefined : open} aria-selected={all}>
      <div
        className="hover:bg-muted/60 flex min-w-0 items-center gap-1.5 rounded px-1 py-1 text-sm"
        style={{ paddingLeft: depth * 16 + 4 }}
      >
        {resource ? (
          <span className="w-4 shrink-0" />
        ) : (
          <button
            type="button"
            className="text-muted-foreground shrink-0"
            aria-label={node.name}
            onClick={() => setOpen(!open)}
          >
            <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
          </button>
        )}
        <Checkbox
          aria-label={resource ? `${resource.name} ${resource.code}` : node.name}
          checked={all ? true : some ? "indeterminate" : false}
          onCheckedChange={() => onToggle(keys, !all)}
        />
        {resource ? (
          <>
            <Badge variant="outline" className="shrink-0">
              {labels[resource.report_kind || resource.kind]}
            </Badge>
            <span className="truncate font-medium" title={resource.name}>
              {resource.name}
            </span>
            <span
              className="text-muted-foreground truncate font-mono text-xs"
              title={resource.code}
            >
              {resource.code}
            </span>
          </>
        ) : (
          <>
            <Folder className="text-muted-foreground size-4 shrink-0" />
            <span className="truncate">{node.name}</span>
          </>
        )}
      </div>
      {!resource && open ? (
        <ul role="group">
          {node.children.map((child) => (
            <ExportRow
              key={child.key}
              node={child}
              depth={depth + 1}
              picked={picked}
              labels={labels}
              onToggle={onToggle}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
