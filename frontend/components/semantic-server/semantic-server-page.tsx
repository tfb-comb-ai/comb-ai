"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCw, Save } from "lucide-react";
import { toast } from "sonner";

import { ee } from "@/lib/ee";
import { ClusterPanel } from "@/components/semantic-server/cluster-panel";
import { InactiveParams, ParamForm } from "@/components/semantic-server/param-form";
import { ServiceCards } from "@/components/semantic-server/service-cards";
import {
  EngineLogPanel,
  QueryLogPanel,
  RetentionPanel,
  UsagePanel,
} from "@/components/system-status/status-panels";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { ApiError } from "@/lib/api";
import {
  useCluster,
  useRestartSemanticServer,
  useSaveSemanticServer,
  useSemanticServerSettings,
  useSemanticServerStatus,
} from "@/lib/semantic-server-hooks";
import {
  affectedServices,
  cleanValues,
  dirtyKeys,
  settleWaiting,
  type Service,
  type Values,
} from "@/lib/semantic-server";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:semanticServer.${key}`, params);

const CONFIRM_WITHIN_MS = 120_000;

function merge(saved: Values, draft: Values): Values {
  const result: Values = {};
  for (const values of [saved, draft]) {
    for (const [group, items] of Object.entries(values)) {
      result[group] = { ...result[group], ...items };
    }
  }
  return result;
}

export default function SemanticServerPage() {
  const { locale } = useLocale();

  const extraTabs = ee.semanticServerTabs.filter((tab) => tab.useVisible());
  const list = (services: string[]) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(
      services.map((s) => t(`service.${s}`)),
    );
  const settings = useSemanticServerSettings();
  const save = useSaveSemanticServer();
  const restart = useRestartSemanticServer();
  const [draft, setDraft] = useState<Values>({});

  const [clearing, setClearing] = useState<Set<string>>(new Set());

  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const [since, setSince] = useState(0);
  const status = useSemanticServerStatus(Object.keys(waiting).length > 0);
  const [confirm, setConfirm] = useState<{ services: Service[]; saveFirst: boolean } | null>(null);

  const cluster = useCluster();
  const apiCount =
    cluster.data?.nodes.flatMap((n) => n.instances).filter((i) => i.service === "cube").length ?? 0;



  const latest = useRef(status.data);
  latest.current = status.data;
  useEffect(() => {
    if (!Object.keys(waiting).length) return;
    const check = () => {
      const outcome = settleWaiting(waiting, latest.current, since, Date.now(), CONFIRM_WITHIN_MS);
      if (outcome.done.length) {
        toast.success(t("restartConfirmed", { services: list(outcome.done) }));
      }
      if (outcome.timedOut) toast.warning(t("restartTimeout"));
      if (outcome.done.length || outcome.timedOut) setWaiting(outcome.remaining);
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [waiting, since]);

  const saved = settings.data?.values ?? {};
  const current = useMemo(() => merge(saved, draft), [saved, draft]);
  const dirty = useMemo(() => dirtyKeys(saved, current), [saved, current]);
  const dirtySet = useMemo(() => new Set(dirty.map(([g, k]) => `${g}.${k}`)), [dirty]);
  const affected = affectedServices(dirty);
  const agentOnline =
    !status.error && !!status.data?.services.find((s) => s.service === "cube-agent")?.online;
  const statusHint = status.error
    ? t("statusReadFailed")
    : !status.data
      ? t("statusChecking")
      : agentOnline
        ? undefined
        : t("agentOffline");
  const busy = save.isPending || restart.isPending;

  if (settings.isPending) return <Skeleton className="h-64 w-full" />;
  if (settings.error) return <p className="text-destructive text-sm">{settings.error.message}</p>;

  const doRestart = (services: Service[]) =>
    restart.mutate(
      { services },
      {
        onSuccess: (result) => {
          setWaiting((prev) => ({ ...prev, ...result.generations }));
          setSince(Date.now());
          toast.info(t("restartRequested"));
        },
        onError: (e) => toast.error(e.message),
      },
    );

  const doSave = (thenRestart: Service[]) =>
    save.mutate(
      {
        values: cleanValues(current),
        clear: [...clearing],
        expected_revision: settings.data.revision,
      },
      {
        onSuccess: () => {
          setDraft({});
          setClearing(new Set());
          toast.success(affected.length ? t("saved") : t("savedImmediate"));
          if (thenRestart.length) doRestart(thenRestart);
        },
        onError: (e) =>
          toast.error(e instanceof ApiError && e.status === 409 ? t("conflict") : e.message),
      },
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-muted-foreground text-sm">{t("description")}</p>
      </div>

      {status.error ? (
        <Alert variant="destructive">
          <AlertTitle>{t("statusReadFailed")}</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-2">
            <p className="break-words whitespace-pre-wrap">{status.error.message}</p>
            <Button
              variant="outline"
              size="sm"
              disabled={status.isFetching}
              onClick={() => void status.refetch()}
            >
              <RotateCw data-icon="inline-start" /> {t("retryStatus")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : !status.data ? (
        <p className="text-muted-foreground text-sm" role="status" aria-live="polite">
          {t("statusChecking")}
        </p>
      ) : null}


      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">{t("tab.overview")}</TabsTrigger>
          <TabsTrigger value="params">{t("tab.params")}</TabsTrigger>
          <TabsTrigger value="usage">{translate("host:m_7a2deb8a253a")}</TabsTrigger>
          <TabsTrigger value="query-log">{translate("host:m_6de4ddd1ac62")}</TabsTrigger>
          <TabsTrigger value="engine-log">{translate("host:m_653be6d85195")}</TabsTrigger>
          <TabsTrigger value="retention">{translate("host:m_73ee420285b4")}</TabsTrigger>
          {extraTabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label()}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview" className="flex flex-col gap-6 pt-2">
          <ClusterPanel />
          <ServiceCards
            status={status.data}
            error={status.error}
            waiting={waiting}
            busy={busy}
            onRestart={(services) => setConfirm({ services, saveFirst: false })}
          />
        </TabsContent>
        <TabsContent value="params" className="flex flex-col gap-4 pt-2">
          <p className="text-muted-foreground text-xs">
            {t("versionNote", { version: settings.data.version })}
          </p>

          {Object.entries(settings.data.running_versions ?? {})
            .filter(([version]) => version !== settings.data.version)
            .map(([version, count]) => (
              <Alert key={version} data-testid="mixed-versions">
                <AlertDescription>{t("mixedVersions", { version, count })}</AlertDescription>
              </Alert>
            ))}
          <ParamForm
            catalog={settings.data.catalog}
            values={current}
            dirty={dirtySet}
            version={settings.data.version}
            check={settings.data.check}
            onChange={(group, key, value) =>
              setDraft((prev) => ({ ...prev, [group]: { ...prev[group], [key]: value } }))
            }
          />
          <InactiveParams
            inactive={settings.data.inactive ?? {}}
            version={settings.data.version}
            clearing={clearing}
            onToggle={(name) =>
              setClearing((prev) => {
                const next = new Set(prev);
                if (!next.delete(name)) next.add(name);
                return next;
              })
            }
          />

          {dirty.length + clearing.size > 0 && (
            <div className="bg-background/95 sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t py-3">
              <Button disabled={busy} onClick={() => doSave([])}>
                <Save /> {t("save")}
              </Button>
              <Button
                variant="outline"
                disabled={!affected.length || !agentOnline || busy}
                title={statusHint}
                onClick={() => setConfirm({ services: affected, saveFirst: true })}
              >
                <RotateCw /> {t("saveAndRestart")}
              </Button>
              <span className="text-muted-foreground text-xs">
                {t("dirtyCount", { count: dirty.length + clearing.size })}
              </span>
            </div>
          )}
        </TabsContent>
        <TabsContent value="usage" className="pt-2">
          <UsagePanel />
        </TabsContent>
        <TabsContent value="query-log" className="pt-2">
          <QueryLogPanel />
        </TabsContent>
        <TabsContent value="engine-log" className="pt-2">
          <EngineLogPanel />
        </TabsContent>
        <TabsContent value="retention" className="pt-2">
          <RetentionPanel />
        </TabsContent>
        {extraTabs.map(({ value, Component }) => (
          <TabsContent key={value} value={value} className="pt-2">
            <Component />
          </TabsContent>
        ))}
      </Tabs>

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("confirmBody", {
                services: list(confirm?.services ?? []),
              })}
              {apiCount > 1 && (
                <span className="text-destructive mt-2 block">{t("cluster.restartAllNodes")}</span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!confirm) return;
                if (confirm.saveFirst) doSave(confirm.services);
                else doRestart(confirm.services);
                setConfirm(null);
              }}
            >
              {t("confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
