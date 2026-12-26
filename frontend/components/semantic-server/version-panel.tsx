"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { ArrowUpCircle, ExternalLink, FileSearch, LoaderCircle } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";
import rehypeSanitize from "rehype-sanitize";
import { toast } from "sonner";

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
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { translate } from "@/i18n/runtime";
import { cn } from "@/lib/utils";
import type { RollingJobOut, VersionOut } from "@/lib/contracts.gen";
import { formatDate, formatInstant } from "@/lib/format";
import { formatElapsed, jobProgress, quietMs } from "@/lib/semantic-server";
import { JobLog } from "@/components/semantic-server/job-log";
import {
  useCancelJob,
  useCheckVersionParams,
  useCubeVersions,
  useRefreshVersions,
  useReleaseNotes,
  useUpgrade,
} from "@/lib/semantic-server-hooks";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:semanticServer.cluster.${key}`, params);

const outboundPlace = () =>
  ["settings.title", "settings.scope.platform", "settings.section.outbound"]
    .map((key) => translate(`common:${key}`))
    .join(" → ");

const DEPLOY_WORKFLOW =
  "https://github.com/tfb-comb-ai/comb-ai/actions";


const QUIET_WARN_MS = 120_000;


function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}


export function JobProgress({ job }: { job: RollingJobOut }) {
  const progress = jobProgress(job);
  const cancel = useCancelJob();
  const running = job.status === "running";
  const now = useNow(running);
  const quiet = running ? quietMs(job, now) : 0;
  const title =
    job.kind === "upgrade" ? t("job.upgrade", { version: job.target_version }) : t("job.restart");
  return (
    <div
      className="flex flex-col gap-1 rounded-md border px-3 py-2 text-sm"
      data-testid="rolling-job"
      data-status={job.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{title}</span>
        <Badge variant={job.status === "failed" ? "destructive" : "secondary"}>
          {t(`job.step.${progress.step}`)}
        </Badge>
        <span className="text-muted-foreground text-xs">
          {t("job.progress", { done: progress.done, total: progress.total })}
          {progress.current && ` · ${t("job.current", { instance: progress.current })}`}
        </span>
        {job.status === "running" && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(job.id, { onError: (e) => toast.error(e.message) })}
          >
            {t("cancelJob")}
          </Button>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Progress
          value={progress.percent}
          aria-label={t("job.percent", { percent: progress.percent })}
          className={cn(
            "h-1.5",
            job.status === "failed" && "[&>[data-slot=progress-indicator]]:bg-destructive",
          )}
        />
        <span className="text-muted-foreground w-10 shrink-0 text-right text-xs tabular-nums">
          {progress.percent}%
        </span>
      </div>
      {running && (
        <p className="text-muted-foreground text-xs" data-testid="job-elapsed">
          {t("job.elapsed", { time: formatElapsed(now - Date.parse(job.created_at)) })}
          {job.step_started_at &&
            ` · ${t("job.stepElapsed", { time: formatElapsed(now - Date.parse(job.step_started_at)) })}`}
        </p>
      )}
      {running && quiet > QUIET_WARN_MS && (
        <p
          className="text-xs text-amber-700 dark:text-amber-400"
          role="status"
          data-testid="job-quiet"
        >
          {t("job.quiet", { minutes: Math.floor(quiet / 60_000) })}
        </p>
      )}
      {job.kind === "upgrade" &&
        !job.automatic &&
        job.status === "running" &&
        job.step === "waiting_pipeline" && (
          <div className="bg-muted/50 mt-1 flex flex-col gap-2 rounded-md border p-3">
            <p className="font-medium">{t("pipelineTitle")}</p>
            <p className="text-muted-foreground text-xs">{t("pipelineHint")}</p>
            <Button variant="outline" size="sm" className="self-start" asChild>
              <a href={DEPLOY_WORKFLOW} target="_blank" rel="noreferrer noopener">
                <ExternalLink /> {t("openDeploy")}
              </a>
            </Button>
          </div>
        )}
      {job.error && (
        <pre className="text-destructive font-sans text-xs whitespace-pre-wrap">{job.error}</pre>
      )}
      <JobLog log={job.log ?? []} defaultOpen={job.status !== "done"} />
    </div>
  );
}


const Markdown = dynamic(() => import("@uiw/react-markdown-preview"), {
  ssr: false,
  loading: () => <Skeleton className="h-24 w-full" />,
});



function ParamCheckNote({ version }: { version: VersionOut }) {
  const check = useCheckVersionParams();
  const result = version.param_check;
  const missing = result?.missing ?? [];
  const defaults = Object.entries(result?.defaults ?? {});
  const added = result?.added ?? [];
  return (
    <div className="text-muted-foreground flex flex-col gap-1 text-xs" data-testid="param-check">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {result?.checked
            ? t("paramChecked") +
              (missing.length ? "" : ` · ${t("paramAllFound")}`) +
              (result.checked_at ? ` · ${formatInstant(result.checked_at)}` : "")
            : t("paramUnchecked")}
        </span>
        {!result?.checked && (
          <Button
            variant="outline"
            size="xs"
            disabled={check.isPending}
            onClick={() =>
              check.mutate(version.version, { onError: (e) => toast.error(e.message) })
            }
          >
            {check.isPending ? <LoaderCircle className="animate-spin" /> : <FileSearch />}
            {t("paramCheck")}
          </Button>
        )}
      </div>
      {!result?.checked && result?.error && (
        <p className="text-destructive break-words">{result.error}</p>
      )}
      {!result?.checked && result?.outbound_blocked && (
        <p data-testid="param-check-outbound-note">
          {t("paramOutboundBlocked", { host: "codeload.github.com", place: outboundPlace() })}
        </p>
      )}
      {missing.length > 0 && (
        <p className="text-amber-700 dark:text-amber-400">
          {t("paramMissing", { params: missing.join(", ") })}
        </p>
      )}
      {defaults.length > 0 && (
        <p>
          {t("paramDefaults", {
            params: defaults
              .map(([key, change]) => `${key} ${change.previous} → ${change.current}`)
              .join(", "),
          })}
        </p>
      )}
      {added.length > 0 && (
        <p className="break-words">{t("paramAdded", { params: added.join(", ") })}</p>
      )}
    </div>
  );
}

function ReleaseNotes({ version }: { version: string }) {
  const notes = useReleaseNotes(version);
  const { resolvedTheme } = useTheme();
  if (notes.isPending) return <Skeleton className="h-24 w-full" />;
  if (notes.error) return <p className="text-muted-foreground text-xs">{notes.error.message}</p>;
  return (
    <div className="flex flex-col gap-1 rounded-md border" data-testid="release-notes">
      <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs">
        <span className="font-medium">{t("releaseNotes", { version })}</span>
        {notes.data.url && (
          <a
            className="text-primary inline-flex items-center gap-1 hover:underline"
            href={notes.data.url}
            target="_blank"
            rel="noreferrer noopener"
          >
            {t("viewOnGithub")} <ExternalLink className="size-3" />
          </a>
        )}
      </div>

      <div className="lightdash-root max-h-80 overflow-auto px-3 py-2 text-sm [&_ol]:list-decimal [&_ul]:list-disc">
        {notes.data.notes.trim() ? (
          <Markdown
            source={notes.data.notes}

            rehypePlugins={[rehypeSanitize]}
            wrapperElement={{ "data-color-mode": resolvedTheme === "dark" ? "dark" : "light" }}
            style={{ background: "transparent", fontSize: "0.875rem" }}
          />
        ) : (
          <p className="text-muted-foreground text-xs">{t("noNotes")}</p>
        )}
      </div>
    </div>
  );
}


export function VersionPanel({
  current,
  running,
  mismatch,
  hasLocalInstances,
  canDeploy = false,
  hasOnlineInstances = true,
}: {
  current: string;

  running: boolean;

  mismatch: boolean;

  hasLocalInstances: boolean;
  canDeploy?: boolean;
  hasOnlineInstances?: boolean;
}) {
  const versions = useCubeVersions();
  const refresh = useRefreshVersions();
  const upgrade = useUpgrade();


  const synced = useRef(false);
  const { mutate: syncVersions } = refresh;
  useEffect(() => {
    if (synced.current) return;
    synced.current = true;
    syncVersions(true);
  }, [syncVersions]);
  const [target, setTarget] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const listed = versions.data?.versions ?? [];
  const chosen = listed.find((v) => v.version === target);
  const fetchedAt = versions.data?.fetched_at;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm">{t("currentVersion", { version: current })}</span>
        <Select
          value={target ?? ""}
          onValueChange={(version) => {
            setTarget(version);
            upgrade.reset();
          }}
          disabled={running || upgrade.isPending}
        >
          <SelectTrigger className="w-64" aria-label={t("targetVersion")}>
            <SelectValue placeholder={t("targetVersion")} />
          </SelectTrigger>
          <SelectContent>
            {listed.map((v) => (
              <SelectItem key={v.version} value={v.version} disabled={v.current && !mismatch}>
                {v.version} · {v.current ? t("currentTag") : t(`versionStatus.${v.status}`)}
                {v.published_at ? ` · ${formatDate(v.published_at)}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="sm"
          disabled={
            !canDeploy || !chosen || (chosen.current && !mismatch) || running || upgrade.isPending
          }
          onClick={() => setConfirm(true)}
        >
          {upgrade.isPending ? <LoaderCircle className="animate-spin" /> : <ArrowUpCircle />}
          {t(upgrade.isPending ? "upgrading" : "deploy")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={refresh.isPending}
          onClick={() => refresh.mutate(false, { onError: (e) => toast.error(e.message) })}
        >
          <RefreshCw className={refresh.isPending ? "animate-spin" : undefined} />
          {t("refreshVersions")}
        </Button>
        <span className="text-muted-foreground text-xs">
          {fetchedAt ? t("versionsSynced", { time: formatInstant(fetchedAt) }) : t("versionsNever")}
        </span>
      </div>
      {!canDeploy && !running && (
        <p className="text-muted-foreground text-xs" role="status">
          {t(hasOnlineInstances ? "deployerUnavailable" : "noAvailableInstance")}
        </p>
      )}
      {upgrade.isPending ? (
        <p className="text-muted-foreground text-xs" role="status" aria-live="polite">
          {t("upgradingHint")}
        </p>
      ) : running ? (
        <p className="text-muted-foreground text-xs">{t("upgradingDisabled")}</p>
      ) : (
        !mismatch &&
        versions.data &&

        (!chosen ? (
          <p className="text-muted-foreground text-xs">{t("pickVersionHint")}</p>
        ) : (
          chosen.current && <p className="text-muted-foreground text-xs">{t("sameVersionHint")}</p>
        ))
      )}
      {upgrade.error && (
        <div
          className="text-destructive flex flex-col gap-1 text-xs"
          role="alert"
          data-testid="cube-upgrade-request-error"
        >
          <p className="font-medium">
            {t("upgradeRequestFailed", { version: upgrade.variables ?? target })}
          </p>
          <p className="break-words whitespace-pre-wrap">{upgrade.error.message}</p>
        </div>
      )}
      {versions.data?.outbound_blocked && (
        <p className="text-muted-foreground text-xs" data-testid="cube-releases-outbound-note">
          {t("releasesOutboundBlocked", { host: "api.github.com", place: outboundPlace() })}
        </p>
      )}
      {(versions.error || versions.data?.error) && (
        <p className="text-destructive text-xs" role="alert">
          {versions.error?.message ?? versions.data?.error}
        </p>
      )}
      {chosen && chosen.status === "unverified" && !chosen.current && (
        <div
          className="flex flex-col gap-1 text-xs text-amber-700 dark:text-amber-400"
          role="note"
          aria-label={t("versionValidationTitle")}
          data-testid="cube-version-validation-note"
        >
          <p className="font-medium">{t("versionValidationTitle")}</p>
          <p>{t("unverifiedHint")}</p>
        </div>
      )}
      {chosen && chosen.removed_params.length > 0 && (
        <span className="text-muted-foreground text-xs">
          {t("removedParams", { params: chosen.removed_params.join(", ") })}
        </span>
      )}
      {chosen && <ParamCheckNote version={chosen} />}
      {target && <ReleaseNotes version={target} />}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("upgradeConfirmTitle", { version: target })}</AlertDialogTitle>
            <AlertDialogDescription>{t("upgradeConfirmBody")}</AlertDialogDescription>
            {hasLocalInstances && (
              <p className="text-muted-foreground text-sm">{t("deployConfirmLocal")}</p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("common:semanticServer.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={!canDeploy || running || upgrade.isPending}
              onClick={() =>
                target &&
                upgrade.mutate(target, {
                  onSuccess: (job) => {
                    setTarget(null);
                    toast.success(t("upgradeStarted", { version: job.target_version ?? target }));
                  },
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              {t("deploy")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
