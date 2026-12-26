"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronRight, FileArchive, Folder } from "lucide-react";
import { Upload } from "@/components/icons/animated";
import { FileDropzone } from "@/components/file-dropzone";

import { FailureIssueTree } from "@/components/code/failure-issues";
import { BlockerList } from "@/components/code/preflight-summary";
import { translate } from "@/i18n/runtime";
import { formatInstant } from "@/lib/format";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/animate-ui/components/radix/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { codeApi } from "@/lib/code-repo";
import type {
  CodeDeploymentDetail,
  FactoryImportItem,
  FactoryImportPreview,
  FactoryImportResult,
  FactoryImportSeedOut,
} from "@/lib/contracts.gen";
import {
  cancelImport,
  confirmImport,
  importConfirmState,
  importSeeds,
  packageKey,
  packageTree,
  readPackage,
  receiptOf,
  missingDependencies,
  stageImport,
  treeKeys,
  withDependencies,
  type PackageNode,
  type PackageResource,
} from "@/lib/factory-migration";
import { useSingleFlight } from "@/lib/single-flight";
import { cn } from "@/lib/utils";

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const PHASES = ["compile", "build", "wait_builds", "replicas", "models", "switch", "done"];

const phaseLabel = (phase: string) =>
  phase === "queued"
    ? translate("host:m_117c113c3b45")
    : PHASES.includes(phase)
      ? translate(`common:codeRepo.deploy.phase.${phase}`)
      : phase;


export function stageTimes(
  timings: Record<string, { work: number; wall?: number | null }> | undefined,
): string {
  const order = ["queued", ...PHASES];
  return Object.entries(timings ?? {})
    .filter(([, t]) => (t.wall ?? t.work) >= 0.05)
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .map(([phase, t]) => `${phaseLabel(phase)} ${(t.wall ?? t.work).toFixed(1)}s`)
    .join(" · ");
}


const LIST_KIND: Record<string, string> = {
  dataset: "collection",
  model: "model",
  table: "table",
  chart: "chart",
  dashboard: "dashboard",
  dataapp: "dataapp",
  perspective: "perspective",
};
type Labels = Record<string, string>;

const ACTION_TEXT = {
  new: "host:m_0006d696d8e1",
  replace: "host:m_4ce4c98eb27e",
  same: "host:m_494bdd740cf0",
} as const;







export function FactoryImportDialog({
  spaceId,
  disabled,
  existing,
  labels,
  canSkipRowPolicy,
  onImported,
}: {
  spaceId: string;
  disabled: boolean;

  existing: Set<string>;
  labels: Labels;

  canSkipRowPolicy: boolean;
  onImported: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [resources, setResources] = useState<PackageResource[] | null>(null);
  const [total, setTotal] = useState(0);

  const [version, setVersion] = useState<{ commit: string; deployedAt?: string } | undefined>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [keepDirectories, setKeepDirectories] = useState(true);
  const [skipRowPolicy, setSkipRowPolicy] = useState(true);
  const [mode, setMode] = useState<"publish" | "draft">("publish");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<FactoryImportPreview | null>(null);

  const [resolutions, setResolutions] = useState<Record<string, "replace" | "new">>({});

  const [blocked, setBlocked] = useState<FactoryImportResult | null>(null);
  const [result, setResult] = useState<FactoryImportResult | null>(null);

  const once = useSingleFlight();


  const abandon = () => {
    if (preview && !result) void cancelImport(spaceId, preview.change_id).catch(() => undefined);
    setPreview(null);
    setBlocked(null);
  };
  const reset = (next: boolean) => {
    if (!next) abandon();
    setOpen(next);
    setFile(null);
    setResources(null);
    setVersion(undefined);
    setPicked(new Set());
    setResolutions({});
    setKeepDirectories(true);
    setSkipRowPolicy(true);
    setMode("publish");
    setError("");
    setPreview(null);
    setBlocked(null);
    setResult(null);
  };
  async function pick(chosen: File | undefined) {
    setFile(chosen ?? null);
    setResolutions({});
    setResources(null);
    setVersion(undefined);
    setError("");
    if (!chosen) return;
    try {
      const pkg = await readPackage(chosen);

      const read = pkg.resources.filter((r) => r.kind !== "graphic");
      setTotal(pkg.resources.length);
      setVersion(pkg.version);
      setResources(read);
      setPicked(new Set(read.map(packageKey)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  const toggle = (keys: string[], on: boolean) => {
    if (!resources) return;
    const next = new Set(picked);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    setPicked(on ? withDependencies(next, resources) : next);
  };
  async function stage(chosen: Record<string, "replace" | "new"> = resolutions) {
    if (!file || !resources || !picked.size) return;
    setBusy(true);
    try {
      const all = picked.size === total;

      setPreview(
        await stageImport(spaceId, file, {
          select: all ? null : [...picked],
          keep_directories: keepDirectories,
          resolutions: chosen,
        }),
      );
    } catch (e) {
      toast.error(translate("host:m_01aaebc96af1"), {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  }
  const rowPolicy = (preview?.blockers ?? []).some((b) => b.kind === "row_policy");

  const ignoreRowPolicy = rowPolicy && canSkipRowPolicy && skipRowPolicy;
  const state = preview ? importConfirmState(preview, ignoreRowPolicy) : null;
  async function confirm() {
    if (!preview || !state) return;
    setBusy(true);
    try {
      const done = await confirmImport(spaceId, preview.change_id, {
        mode: state.dataOnly ? "publish" : mode,
        ignore_row_policy: ignoreRowPolicy,
      });
      if (done.state === "blocked") setBlocked(done);
      else {
        setResult(done);
        onImported();
      }
    } catch (e) {
      toast.error(translate("host:m_01aaebc96af1"), {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  }
  const confirmLabel = !state
    ? ""
    : state.dataOnly
      ? translate("host:m_955e6f6be0d1")
      : mode === "draft"
        ? translate("host:m_9ef4a0c839ac")
        : state.askAdmin || state.needsApproval
          ? translate("host:m_b482f1f085b1")
          : translate("host:m_5b7b79e0001f");

  return (
    <>
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => reset(true)}>
        <Upload /> {translate("host:m_576d81bb0631")}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !busy && reset(next)}>


        <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl">
          {result && preview ? (
            <ImportDone
              spaceId={spaceId}
              importId={preview.change_id}
              result={result}
              onDone={onImported}
              onClose={() => reset(false)}
            />
          ) : preview && state ? (
            <>
              <DialogHeader>
                <DialogTitle>{translate("host:m_588eb10952b3")}</DialogTitle>
                <DialogDescription>{translate("host:m_e295e383db98")}</DialogDescription>
              </DialogHeader>
              <ul
                aria-label={translate("host:m_588eb10952b3")}
                className="flex max-h-72 flex-col gap-1 overflow-y-auto rounded-md border p-1"
              >
                {preview.items.map((item) => (
                  <PreviewItem
                    key={`${item.kind}:${item.source_code || item.code}`}
                    item={item}
                    labels={labels}
                    busy={busy}
                    onChoose={(choice) => {
                      const next = {
                        ...resolutions,
                        [`${item.kind}:${item.source_code || item.code}`]: choice,
                      };
                      setResolutions(next);
                      void stage(next);
                    }}
                  />
                ))}
              </ul>
              {blocked ? (
                <Alert variant="destructive">
                  <AlertDescription>{translate("host:m_ed6176af4787")}</AlertDescription>
                </Alert>
              ) : null}
              {(blocked?.blockers ?? preview.blockers ?? []).length ? (
                <BlockerList blockers={blocked?.blockers ?? preview.blockers} />
              ) : null}
              {preview.warnings?.length ? (
                <Alert>
                  <AlertDescription className="flex flex-col gap-1 text-xs">
                    <p className="font-medium">{translate("host:m_d8c6df071006")}</p>
                    <ul className="list-disc pl-4 [overflow-wrap:anywhere]">
                      {preview.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              {rowPolicy ? (
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={ignoreRowPolicy}
                    onCheckedChange={(on) => setSkipRowPolicy(on === true)}
                    disabled={busy || !canSkipRowPolicy}
                    aria-label={translate("host:m_7e8c12ce694f")}
                    className="mt-0.5"
                  />
                  <span className="flex flex-col">
                    {translate("host:m_7e8c12ce694f")}
                    <span className="text-muted-foreground text-xs">
                      {canSkipRowPolicy
                        ? translate("host:m_f7d4e73c96d8")
                        : translate("host:m_ed3635d5b09e")}
                    </span>
                  </span>
                </label>
              ) : null}
              {state.dataOnly ? (
                <p className="text-sm">{translate("host:m_28ecd1af75ff")}</p>
              ) : (
                <RadioGroup
                  value={mode}
                  onValueChange={(value) => setMode(value as "publish" | "draft")}
                  className="gap-2 text-sm"
                >
                  {(
                    [
                      ["publish", "host:m_5b7b79e0001f", "host:m_132251ed43bf"],
                      ["draft", "host:m_9ef4a0c839ac", "host:m_a4083479c5c2"],
                    ] as const
                  ).map(([value, label, hint]) => (
                    <label key={value} className="flex cursor-pointer items-start gap-2">
                      <RadioGroupItem value={value} className="mt-0.5" disabled={busy} />
                      <span className="flex flex-col">
                        {translate(label)}
                        <span className="text-muted-foreground text-xs">{translate(hint)}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              )}
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={abandon}>
                  {translate("host:m_3160fc9159f0")}
                </Button>
                <Button
                  disabled={busy || (mode === "publish" && !state.canPublish)}
                  onClick={() => void once(confirm)}
                >
                  {busy ? translate("host:m_b2d2f7bccbee") : confirmLabel}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{translate("host:m_577bf848ed22")}</DialogTitle>
                <DialogDescription>{translate("host:m_1dcb4fcd5fc0")}</DialogDescription>
              </DialogHeader>
              <FileDropzone
                accept=".zip,application/zip"
                icon={<FileArchive />}
                label={translate("host:m_2edb9dfe05df")}
                title={translate("host:m_1c11f14ccf8b")}
                hint={translate("host:m_0b1fb6fc48f0")}
                fileName={file?.name}
                disabled={busy}
                onPick={(chosen) => void pick(chosen)}
              />
              {error ? (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              {resources ? (
                <div className="flex min-h-0 flex-col gap-1.5">
                  {version ? (
                    <p className="text-muted-foreground text-xs">
                      {translate("host:m_74efa9f75017", {
                        v0: formatInstant(version.deployedAt),
                        v1: version.commit.slice(0, 7),
                      })}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {translate("host:m_b8dc4c35a38b")}
                    <span className="text-muted-foreground text-xs font-normal">
                      {translate("host:m_c3a3d0f00d32")}
                    </span>
                  </div>
                  <ul
                    role="tree"
                    aria-label={translate("host:m_b8dc4c35a38b")}
                    className="max-h-80 overflow-y-auto rounded-md border p-1"
                  >
                    {packageTree(resources).map((node) => (
                      <TreeRow
                        key={node.key}
                        node={node}
                        depth={0}
                        picked={picked}
                        existing={existing}
                        labels={labels}
                        disabled={busy}
                        onToggle={toggle}
                      />
                    ))}
                  </ul>
                  {missingDependencies(picked, resources).map(({ model, used }) => (
                    <p key={`${model}\0${used}`} className="text-warning-foreground text-xs">
                      {translate("host:m_fa40f281fb98", { v0: model, v1: used })}
                    </p>
                  ))}
                </div>
              ) : null}
              {resources ? (
                <label className="flex items-start gap-2 text-sm">
                  <Switch
                    checked={keepDirectories}
                    onCheckedChange={setKeepDirectories}
                    disabled={busy}
                    aria-label={translate("host:m_76e2c59012de")}
                  />
                  <span className="flex flex-col">
                    {translate("host:m_76e2c59012de")}
                    <span className="text-muted-foreground text-xs">
                      {translate("host:m_f2d8d04270da")}
                    </span>
                  </span>
                </label>
              ) : null}
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={() => reset(false)}>
                  {translate("host:m_2cd0f3be8738")}
                </Button>
                <Button
                  disabled={!resources || !picked.size || busy}
                  onClick={() => void once(stage)}
                >
                  {busy ? translate("host:m_d2cf7dffa621") : translate("host:m_3b5e1040d982")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}





function PreviewItem({
  item,
  labels,
  busy,
  onChoose,
}: {
  item: FactoryImportItem;
  labels: Labels;
  busy: boolean;
  onChoose: (choice: "replace" | "new") => void;
}) {
  const recoded = !!item.source_code && item.source_code !== item.code && item.choice !== "replace";
  return (
    <li className="px-1 py-1 text-sm">
      <div className="flex min-w-0 items-center gap-1.5">
        <Badge variant="outline" className="shrink-0">
          {labels[LIST_KIND[item.kind]]}
        </Badge>
        <span className="truncate font-medium" title={item.name}>
          {item.name}
        </span>
        <span className="text-muted-foreground truncate font-mono text-xs" title={item.code}>
          {item.code}
        </span>
        <Badge
          variant={item.action === "same" ? "secondary" : "outline"}
          className={cn("ml-auto shrink-0", item.action === "replace" && "text-warning-foreground")}
        >
          {translate(ACTION_TEXT[item.action])}
        </Badge>
      </div>
      {recoded ? (
        <p className="text-muted-foreground pl-6 text-xs">
          {translate("host:m_4f1ee60e5b24", { v0: item.source_code ?? "" })}
        </p>
      ) : null}
      {item.match ? (
        <div className="flex flex-wrap items-center gap-1.5 pl-6 text-xs">
          <span className="text-warning-foreground">
            {translate("host:m_d7b5a0502c39", { v0: item.match.name || item.match.code })}
          </span>
          {(["replace", "new"] as const).map((choice) => (
            <Button
              key={choice}
              type="button"
              size="sm"
              className="h-6 px-2 text-xs"
              variant={item.choice === choice ? "default" : "outline"}
              aria-pressed={item.choice === choice}
              disabled={busy}
              onClick={() => item.choice !== choice && onChoose(choice)}
            >
              {translate(choice === "replace" ? "host:m_c1c3aecfc039" : "host:m_c46a2fb9bc8e")}
            </Button>
          ))}
        </div>
      ) : null}
      {item.tables?.length ? (
        <ul className="text-muted-foreground mt-0.5 pl-6 text-xs">
          {item.tables.map((table) => (
            <li key={table.table_id} className="flex gap-2 py-0.5">
              {table.table_id ? (

                <span className="min-w-0 truncate" title={table.table_id}>
                  {table.name || table.table_id}
                </span>
              ) : null}
              <span className="shrink-0">
                {table.data === "imported"
                  ? translate("host:m_0c839b52351b", { v0: table.rows ?? 0 })
                  : table.data === "kept"
                    ? translate("host:m_f2d7181d5546")
                    : translate("host:m_4f700135b9ac")}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function TreeRow({
  node,
  depth,
  picked,
  existing,
  labels,
  disabled,
  onToggle,
}: {
  node: PackageNode;
  depth: number;
  picked: Set<string>;
  existing: Set<string>;
  labels: Labels;
  disabled: boolean;
  onToggle: (keys: string[], on: boolean) => void;
}) {
  const [open, setOpen] = useState(true);
  const keys = treeKeys(node, packageKey);
  const all = keys.every((key) => picked.has(key));
  const some = keys.some((key) => picked.has(key));
  const resource = node.resource;
  const kind = resource ? LIST_KIND[resource.kind] : null;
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
          disabled={disabled}
          onCheckedChange={() => onToggle(keys, !all)}
        />
        {resource && kind ? (
          <>
            <Badge variant="outline" className="shrink-0">
              {labels[kind]}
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
            {existing.has(`${kind}:${resource.code}`) ? (
              <span className="text-warning-foreground ml-auto shrink-0 text-xs">
                {translate("host:m_ce33af1f71c8")}
              </span>
            ) : null}
          </>
        ) : (
          <>
            <Folder className="text-muted-foreground size-4 shrink-0" />
            <span className="truncate">{node.name}</span>
          </>
        )}
      </div>
      {resource?.tableList.length ? (
        <ul className="text-muted-foreground text-xs">
          {resource.tableList.map((table) => (
            <li
              key={table.id}
              className="flex gap-2 py-0.5"
              style={{ paddingLeft: (depth + 1) * 16 + 32 }}
            >
              <span className="truncate">{table.name}</span>
              <span className="shrink-0">
                {translate("host:m_df4fb2cfbf79", { v0: table.rows })}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {!resource && open ? (
        <ul role="group">
          {node.children.map((child) => (
            <TreeRow
              key={child.key}
              node={child}
              depth={depth + 1}
              picked={picked}
              existing={existing}
              labels={labels}
              disabled={disabled}
              onToggle={onToggle}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}


const ACTIVE = new Set(["pending", "queued", "running"]);


function receiptText(seed: FactoryImportSeedOut, deploying: boolean): string {
  const state = receiptOf(seed, deploying);
  if (state === "pending") return translate("host:m_a4dff37f556f");
  if (state === "unused") return translate("host:m_66077de6e140", { v0: seed.note ?? "" });
  return seed.kind === "dataset"
    ? translate("host:m_a6e0a11454b5", { v0: seed.version ?? "", v1: seed.rows })
    : translate("host:m_911b08aef747", { v0: seed.rows });
}


function ImportDone({
  spaceId,
  importId,
  result,
  onDone,
  onClose,
}: {
  spaceId: string;
  importId: string;
  result: FactoryImportResult;
  onDone: () => void;
  onClose: () => void;
}) {
  const id = result.deployment_id;
  const deployment = useQuery({
    queryKey: ["factory-import-deployment", spaceId, id],
    queryFn: async ({ signal }) => {
      const found = await api.get<CodeDeploymentDetail>(
        codeApi(spaceId, `/deployments/${id}`),
        signal,
      );
      if (!ACTIVE.has(String(found.status))) onDone();
      return found;
    },
    enabled: !!id,
    refetchInterval: (query) =>
      query.state.data && !ACTIVE.has(String(query.state.data.status)) ? false : 2000,
  });
  const status = String(deployment.data?.status ?? "");

  const deploying =
    result.state !== "building" && !(id && status && !ACTIVE.has(status) && deployment.data);
  const watching = result.state === "building" || (!!id && (!status || ACTIVE.has(status)));
  const receipt = useQuery({
    queryKey: ["factory-import-receipt", spaceId, importId, status],
    queryFn: ({ signal }) => importSeeds(spaceId, importId, signal),
    refetchInterval: (query) =>
      watching || query.state.data?.some((s) => s.status === "running") ? 3000 : false,
  });
  const seeds = receipt.data ?? [];
  const headline =
    result.state === "draft"
      ? translate("host:m_041f37909561")
      : result.state === "awaiting_approval"
        ? translate("host:m_c44493059912")
        : result.state === "building"
          ? translate("host:m_ed00f1964d71")
          : !id
            ? translate("host:m_5b41abae3e44")
            : status === "succeeded"
              ? translate("host:m_9e947d92dc74")
              : status && !ACTIVE.has(status)
                ?

                  translate("host:m_a4cad4c02046", {
                    v0: clip(String(deployment.data?.error || status), 200),
                  })
                : deployment.data?.phase
                  ? `${translate("host:m_0ae7a302c7ce")} · ${phaseLabel(String(deployment.data.phase))}`
                  : translate("host:m_0ae7a302c7ce");
  const failed = !!status && status !== "succeeded" && !ACTIVE.has(status);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{translate("host:m_f62f58be54a1")}</DialogTitle>
      </DialogHeader>
      <p role="status" className="text-sm [overflow-wrap:anywhere]" data-testid="import-headline">
        {headline}
      </p>
      {deployment.data && !ACTIVE.has(status) && stageTimes(deployment.data.timings) ? (
        <p className="text-muted-foreground text-xs" data-testid="import-stage-times">
          {translate("host:m_b6d24b5c0c52", { v0: stageTimes(deployment.data.timings) })}
        </p>
      ) : null}
      {failed && deployment.data?.issues?.length ? (
        <FailureIssueTree issues={deployment.data.issues} className="max-h-48 rounded border p-1" />
      ) : null}
      {seeds.length ? (
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium">{translate("host:m_bfef4b938234")}</p>


          <ul
            aria-label={translate("host:m_bfef4b938234")}
            className="max-h-72 overflow-y-auto text-xs"
          >
            {seeds.map((seed) => (
              <li key={`${seed.kind}:${seed.code}:${seed.table_id}`} className="flex gap-2 py-0.5">
                <span
                  className="text-muted-foreground min-w-0 flex-1 truncate"
                  title={seed.table_id ? `${seed.code} / ${seed.table_id}` : seed.code}
                >
                  {seed.table_id
                    ? `${seed.name || seed.code} / ${seed.table_name || seed.table_id}`
                    : seed.name || seed.code}
                </span>
                <span className="shrink-0">{receiptText(seed, deploying)}</span>
              </li>
            ))}
          </ul>
          {seeds.some((seed) => receiptOf(seed, deploying) === "unused") ? (
            <p className="text-muted-foreground text-xs">{translate("host:m_18d2eca24629")}</p>
          ) : null}
        </div>
      ) : null}
      {result.warnings?.length ? (
        <Alert>
          <AlertDescription className="flex flex-col gap-1 text-xs">
            <p className="font-medium">{translate("host:m_d8c6df071006")}</p>
            <ul className="list-disc pl-4 [overflow-wrap:anywhere]">
              {result.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      <DialogFooter>
        <Button onClick={onClose}>{translate("host:m_de32e20193ad")}</Button>
      </DialogFooter>
    </>
  );
}
