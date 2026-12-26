"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { CodeKeyRotation, CodeKeyStatus } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.key.${key}`, params);
const KEY = ["admin", "code-key"];


export function CodeKeyCard() {
  const client = useQueryClient();
  const status = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<CodeKeyStatus>("/admin/code-key", signal),
  });
  const [busy, setBusy] = useState(false);
  if (!status.data) return null;
  const { source, versions } = status.data;
  const current = versions.at(-1)?.version;
  async function rotate() {
    setBusy(true);
    try {
      const done = await api.post<CodeKeyRotation>("/admin/code-key/rotate");
      toast.success(t("rotated", { version: done.version }));
      await client.invalidateQueries({ queryKey: KEY });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {t("title")}
          {source && <Badge variant="secondary">{t(`source.${source}`)}</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {!source ? (
          <p className="text-muted-foreground">{t("off")}</p>
        ) : (
          <>
            <p className="text-muted-foreground">{t("hint")}</p>
            <div>
              <span className="text-muted-foreground">{t("versions")}：</span>
              {versions.length ? (
                <ul className="mt-1 space-y-0.5">
                  {versions.map((item) => (
                    <li key={item.version} className="flex items-center gap-2">
                      <span className="tabular-nums">v{item.version}</span>
                      <span className="text-muted-foreground text-xs">
                        {formatInstant(item.created_at)}
                      </span>
                      {item.version === current && <Badge variant="outline">{t("current")}</Badge>}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-muted-foreground">{t("none")}</span>
              )}
            </div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void rotate()}>
              {t("rotate")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
