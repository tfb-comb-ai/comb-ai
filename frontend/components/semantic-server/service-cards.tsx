"use client";

import { RotateCw } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { translate } from "@/i18n/runtime";
import type { SemanticServerStatus } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { restartConfirmed, SERVICES, STATUS_SERVICES, type Service } from "@/lib/semantic-server";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:semanticServer.${key}`, params);

export function ServiceCards({
  status,
  error,
  waiting,
  busy,
  onRestart,
}: {
  status: SemanticServerStatus | undefined;
  error?: Error | null;

  waiting: Record<string, number>;
  busy: boolean;
  onRestart: (services: Service[]) => void;
}) {
  const known = !!status && !error;
  const agentOnline = known && !!status.services.find((s) => s.service === "cube-agent")?.online;
  const blocked = busy || !agentOnline;
  const blockedReason = error
    ? t("statusReadFailed")
    : !status
      ? t("statusChecking")
      : agentOnline
        ? undefined
        : t("agentOffline");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t("servicesTitle")}</h3>
        <Button
          variant="outline"
          size="sm"
          disabled={blocked}
          title={blockedReason}
          onClick={() => onRestart(SERVICES)}
        >
          <RotateCw /> {t("restartAll")}
        </Button>
      </div>
      {known && !agentOnline && (
        <p className="text-destructive text-sm" role="alert">
          {t("agentOffline")}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STATUS_SERVICES.map((name) => {
          const item = known ? status.services.find((s) => s.service === name) : undefined;
          const pending = waiting[name] !== undefined;
          const restarting = known && pending && !restartConfirmed(status, name, waiting[name]);
          return (
            <Card key={name} data-service={name}>
              <CardHeader className="pb-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  {t(`service.${name}`)}

                  {!known || (!agentOnline && name !== "cube-agent") ? (
                    <Badge variant="outline">
                      {t(!status && !error ? "statusChecking" : "unknown")}
                    </Badge>
                  ) : (
                    <Badge variant={item?.online ? "secondary" : "destructive"}>
                      {item?.online ? t("online") : t("offline")}
                    </Badge>
                  )}
                  {restarting && <Badge variant="outline">{t("restarting")}</Badge>}
                  {!restarting && item?.pending_restart && (
                    <Badge variant="outline">{t("pendingRestart")}</Badge>
                  )}
                  {item?.fallback && <Badge variant="destructive">{t("fallback")}</Badge>}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-muted-foreground flex flex-col gap-1 text-xs">
                <span>
                  {t("startedAt")}
                  {item?.started_at ? formatInstant(item.started_at) : "—"}
                </span>
                {name !== "cube-agent" && (
                  <span>
                    {t("generation", {
                      running: item?.running_generation ?? "—",
                      requested: item?.generation ?? 0,
                    })}
                  </span>
                )}
                {item?.fallback && <span className="text-destructive">{t("fallbackHint")}</span>}
                {name !== "cube-agent" && (
                  <Button
                    className="mt-2 self-start"
                    variant="outline"
                    size="sm"
                    disabled={blocked}
                    title={blockedReason}
                    onClick={() => onRestart([name as Service])}
                  >
                    <RotateCw /> {t("restart")}
                  </Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
