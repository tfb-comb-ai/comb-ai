"use client";

import Link from "next/link";
import { useState } from "react";
import { Cable, RefreshCcw } from "lucide-react";
import { toast } from "sonner";

import { AddNodeDialog } from "@/components/semantic-server/add-node-dialog";
import { JobProgress, VersionPanel } from "@/components/semantic-server/version-panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { translate } from "@/i18n/runtime";
import type { ClusterOverview, CubeInstanceStatus, NodeOut } from "@/lib/contracts.gen";
import { useCubeInstances } from "@/lib/cube-ops-hooks";
import { DRIVERS_PAGE } from "@/lib/drivers";
import { formatInstant } from "@/lib/format";
import { formatDuration } from "@/lib/system-status";
import { mismatched, STATE_BADGE } from "@/lib/semantic-server";
import { useFeature } from "@/lib/license";
import {
  useCluster,
  useInstanceAction,
  useRemoveNode,
  useRollingRestart,
} from "@/lib/semantic-server-hooks";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:semanticServer.cluster.${key}`, params);

type Confirm = { kind: "rolling" } | { kind: "remove"; node: string };

type Stats = Map<string, CubeInstanceStatus>;

function NodeRows({ node, busy, stats }: { node: NodeOut; busy: boolean; stats: Stats }) {
  const action = useInstanceAction();
  const run = (id: string, kind: "drain" | "undrain" | "restart") =>
    action.mutate(
      { id, action: kind },
      { onSuccess: () => toast.success(t("done")), onError: (e) => toast.error(e.message) },
    );
  return (
    <>
      {node.instances.map((instance, index) => (
        <TableRow key={instance.id} data-instance={instance.id} data-state={instance.state}>
          {index === 0 && (
            <TableCell rowSpan={node.instances.length} className="align-top">
              <div className="flex flex-col gap-1">
                <span className="flex flex-wrap items-center gap-1 font-medium">
                  {node.id}
                  {node.local && <Badge variant="outline">{t("local")}</Badge>}
                  <Badge variant="outline">{t(`role.${node.role}`)}</Badge>
                  {!node.online && <Badge variant="destructive">{t("agentOffline")}</Badge>}
                  {node.cube_js_mismatch && (
                    <Badge variant="destructive" title={t("cubeJsMismatchHint")}>
                      {t("cubeJsMismatch")}
                    </Badge>
                  )}
                </span>
                <span className="text-muted-foreground text-xs">
                  {node.address || node.hostname}
                </span>
                <span className="text-muted-foreground text-xs">
                  {t("lastSeen", { time: formatInstant(node.last_seen_at) })}
                </span>
              </div>
            </TableCell>
          )}
          <TableCell>{translate(`common:semanticServer.service.${instance.service}`)}</TableCell>
          <TableCell>
            <Badge variant={STATE_BADGE[instance.state]}>{t(`state.${instance.state}`)}</Badge>
            {instance.error && (
              <p className="text-destructive mt-1 max-w-xs text-xs break-all">{instance.error}</p>
            )}
          </TableCell>
          <TableCell className="text-xs tabular-nums">
            {(() => {

              const stat = stats.get(instance.url.replace(/\/$/, ""));
              if (instance.service !== "cube" || !stat) return "—";
              return `${stat.calls_24h ?? 0} · ${formatDuration(stat.latency_ms ?? null)}`;
            })()}
          </TableCell>
          <TableCell className={instance.version_mismatch ? "text-destructive font-medium" : ""}>
            {instance.version ?? "—"}
            {instance.version_mismatch && ` → ${instance.target_version}`}
          </TableCell>
          <TableCell className="text-muted-foreground text-xs">
            {instance.url || "—"}
            <br />
            {formatInstant(instance.started_at)}
          </TableCell>
          <TableCell>
            {instance.service === "cube" && (
              <div className="flex flex-wrap gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || action.isPending}
                  onClick={() => run(instance.id, instance.drained ? "undrain" : "drain")}
                >
                  {instance.drained ? t("undrain") : t("drain")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || action.isPending}
                  onClick={() => run(instance.id, "restart")}
                >
                  {t("restart")}
                </Button>
              </div>
            )}
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}



function DrainedBanner({ nodes, job }: { nodes: NodeOut[]; job: ClusterOverview["job"] }) {
  const action = useInstanceAction();
  const drained = nodes.flatMap((node) =>
    node.instances.filter((instance) => instance.service === "cube" && instance.drained),
  );
  if (drained.length === 0 || job?.status === "running") return null;
  const failed =
    job?.status === "failed" && drained.some((instance) => job.instances.includes(instance.id))
      ? (job.error.split("\n")[0] ?? "")
      : "";
  return (
    <div
      role="alert"
      data-testid="drained-banner"
      className="border-destructive/40 bg-destructive/5 flex flex-col gap-2 rounded-md border p-3 text-sm"
    >
      <p className="font-medium">
        {t("drainedBanner", { instances: drained.map((instance) => instance.id).join(", ") })}
      </p>
      {failed && <p className="text-muted-foreground">{t("drainedReason", { error: failed })}</p>}
      <p className="text-muted-foreground text-xs">{t("drainedHint")}</p>
      <div className="flex flex-wrap gap-2">
        {drained.map((instance) => (
          <Button
            key={instance.id}
            size="sm"
            disabled={action.isPending}
            onClick={() =>
              action.mutate(
                { id: instance.id, action: "undrain" },
                {
                  onSuccess: () => toast.success(t("done")),
                  onError: (e) => toast.error(e.message),
                },
              )
            }
          >
            {t("undrain")} {drained.length > 1 ? instance.id : ""}
          </Button>
        ))}
      </div>
    </div>
  );
}


export function ClusterPanel() {
  const cluster = useCluster();
  const instances = useCubeInstances();
  const stats: Stats = new Map(
    (instances.data ?? []).map((item) => [item.instance.replace(/\/$/, ""), item]),
  );
  const rolling = useRollingRestart();
  const remove = useRemoveNode();
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const canAdd = useFeature("cube_cluster");
  const data = cluster.data;
  const running = data?.job?.status === "running";
  const drift = mismatched(data);

  if (cluster.error) return <p className="text-destructive text-sm">{cluster.error.message}</p>;
  if (!data) return null;

  return (
    <section className="flex flex-col gap-3" data-testid="cluster-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-medium">{t("title")}</h3>
          <p className="text-muted-foreground text-xs">{t("description")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" asChild>
            <Link href={DRIVERS_PAGE}>
              <Cable /> {t("drivers")}
            </Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={running || rolling.isPending}
            onClick={() => setConfirm({ kind: "rolling" })}
          >
            <RefreshCcw /> {t("rollingRestart")}
          </Button>
          {canAdd && <AddNodeDialog publicApiUrl={data.public_api_url ?? ""} />}
        </div>
      </div>
      <VersionPanel
        current={data.target_version}
        running={running}
        mismatch={data.version_mismatch}
        hasOnlineInstances={data.nodes.some(
          (node) =>
            node.online &&
            node.instances.some(
              (instance) => instance.service === "cube" && instance.state === "online",
            ),
        )}
        canDeploy={
          data.nodes.some(
            (node) =>
              node.online &&
              node.instances.some(
                (instance) => instance.service === "cube" && instance.state === "online",
              ),
          ) &&
          data.nodes
            .filter(
              (node) =>
                node.online &&
                node.instances.some(
                  (instance) => instance.service === "cube" && instance.state === "online",
                ),
            )
            .every((node) => node.deployment_online)
        }
        hasLocalInstances={data.nodes.some(
          (node) => node.local && node.instances.some((instance) => instance.service === "cube"),
        )}
      />
      {data.job && <JobProgress job={data.job} />}
      <DrainedBanner nodes={data.nodes} job={data.job} />
      {drift.length > 0 && (
        <p className="text-destructive text-sm" role="alert">
          {t("versionMismatch", { instances: drift.join(", ") })}
        </p>
      )}
      {data.nodes.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("col.node")}</TableHead>
                <TableHead>{t("col.instance")}</TableHead>
                <TableHead>{t("col.state")}</TableHead>
                <TableHead>{t("col.calls")}</TableHead>
                <TableHead>{t("col.version")}</TableHead>
                <TableHead>{t("col.address")}</TableHead>
                <TableHead>{t("col.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.nodes.map((node) => (
                <NodeRows key={node.id} node={node} busy={running} stats={stats} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data.nodes.some((node) => !node.local) && (
        <div className="flex flex-wrap gap-2">
          {data.nodes
            .filter((node) => !node.local)
            .map((node) => (
              <Button
                key={node.id}
                variant="ghost"
                size="sm"
                className="text-destructive"
                onClick={() => setConfirm({ kind: "remove", node: node.id })}
              >
                {t("remove")} {node.id}
              </Button>
            ))}
        </div>
      )}

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "remove" ? t("removeConfirmTitle") : t("rollingRestart")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "remove"
                ? t("removeConfirmBody", { node: confirm.node })
                : t("rollingConfirmBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("common:semanticServer.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm?.kind === "remove") {
                  remove.mutate(confirm.node, { onError: (e) => toast.error(e.message) });
                } else {
                  rolling.mutate(undefined, { onError: (e) => toast.error(e.message) });
                }
                setConfirm(null);
              }}
            >
              {confirm?.kind === "remove" ? t("removeConfirm") : t("start")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
