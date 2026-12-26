"use client";

import { Database } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import {
  useDatabaseStatus,
  useMigrateDatabase,
  useResetDatabase,
  useTestDatabase,
} from "@/lib/assistant/admin-hooks";
import { canMigrate, conversationsIn, needsOverwrite } from "@/lib/assistant/database-flow";
import { t } from "@/lib/assistant/text";
import type { DatabaseTestOut } from "@/lib/assistant.gen";
import { confirmDialog } from "@/lib/confirm";

const stateText = (info: DatabaseTestOut): string =>
  info.schema_state === "has_data"
    ? t.dbStateHasData(conversationsIn(info.tables))
    : info.schema_state === "empty"
      ? t.dbStateEmpty()
      : t.dbStateAbsent();





export function DatabaseTab() {
  const { locale: uiLocale } = useLocale();
  const status = useDatabaseStatus();
  const test = useTestDatabase();
  const migrate = useMigrateDatabase();
  const reset = useResetDatabase();
  const [url, setUrl] = useState("");
  const [tested, setTested] = useState<DatabaseTestOut | null>(null);
  if (status.isPending) return <Skeleton className="h-48 w-full" />;
  if (status.error)
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{status.error.message}</AlertDescription>
      </Alert>
    );
  const data = status.data!;
  const busy = migrate.isPending || reset.isPending || data.migrating;

  const runTest = () =>
    test.mutate(url.trim(), {
      onSuccess: setTested,
      onError: (e) => {
        setTested(null);
        toast.error(e.message);
      },
    });


  const attempt = async (send: (overwrite: boolean) => Promise<unknown>, done: string) => {
    try {
      await send(false);
    } catch (error) {
      if (!needsOverwrite(error)) {
        toast.error((error as Error).message);
        return;
      }
      const ok = await confirmDialog({
        title: t.dbOverwriteTitle(),
        description: (error as Error).message,
        confirmLabel: t.dbOverwriteConfirm(),
        destructive: true,
      });
      if (!ok) return;
      try {
        await send(true);
      } catch (again) {
        toast.error((again as Error).message);
        return;
      }
    }
    toast.success(done);
    setUrl("");
    setTested(null);
  };

  const doMigrate = async () => {
    const ok = await confirmDialog({
      title: t.dbMigrateConfirmTitle(),
      description: t.dbMigrateConfirmBody(),
      confirmLabel: t.dbMigrate(),
    });
    if (!ok) return;
    await attempt(
      (overwrite) => migrate.mutateAsync({ url: url.trim(), overwrite }),
      t.dbMigrated(),
    );
  };
  const doReset = async () => {
    const ok = await confirmDialog({
      title: t.dbResetConfirmTitle(),
      description: t.dbResetConfirmBody(),
      confirmLabel: t.dbReset(),
    });
    if (!ok) return;
    await attempt((overwrite) => reset.mutateAsync(overwrite), t.dbResetDone());
  };

  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-muted-foreground text-sm">{t.dbHint()}</p>

      <Card data-slot="database-current" data-kind={data.kind}>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Database className="size-4" />
            <CardTitle>{t.dbCurrent()}</CardTitle>
            <Badge variant={data.kind === "external" ? "default" : "secondary"}>
              {data.kind === "external" ? t.dbExternalLabel() : t.dbSystemLabel()}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="font-mono text-xs break-all" data-slot="database-label">
            {data.label}
          </p>
          <p className="text-muted-foreground text-xs">
            {data.schema_version ? t.dbSchemaVersion(data.schema_version) : null}
            {data.migrated_at
              ? ` · ${t.dbMigratedAt(new Date(data.migrated_at).toLocaleString(uiLocale))}`
              : ""}
          </p>
          {data.last_error ? (
            <Alert variant="destructive" role="alert" data-slot="database-last-error">
              <AlertDescription>{t.dbLastError(data.last_error)}</AlertDescription>
            </Alert>
          ) : null}
          <Collapsible>
            <CollapsibleTrigger className="text-primary text-xs underline">
              {t.dbTables()}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="mt-1 grid gap-x-6 text-xs sm:grid-cols-2" data-slot="database-tables">
                {data.tables.map((table) => (
                  <li key={table.name} className="flex justify-between gap-2">
                    <span className="font-mono">{table.name}</span>
                    <span>{table.rows}</span>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
          {data.kind === "external" ? (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void doReset()}>
              {t.dbReset()}
            </Button>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.dbTargetTitle()}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.secret_key_configured ? null : (
            <Alert variant="destructive" role="alert" data-slot="database-secret-missing">
              <AlertDescription>{t.dbSecretMissing()}</AlertDescription>
            </Alert>
          )}
          <Field>
            <FieldLabel htmlFor="db-url">{t.dbUrlLabel()}</FieldLabel>
            <Input
              id="db-url"
              autoComplete="off"
              spellCheck={false}
              placeholder={t.dbUrlPlaceholder()}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setTested(null);
              }}
            />
            <FieldDescription>{t.dbUrlHint()}</FieldDescription>
          </Field>
          {tested ? (
            <Alert
              variant={tested.ok ? "default" : "destructive"}
              role="status"
              data-slot="database-test-result"
            >
              <AlertDescription className="space-y-1">
                <p>
                  {tested.ok ? t.dbTestOk(tested.server_version) : t.dbTestFailed(tested.message)}
                </p>
                {tested.ok ? <p>{stateText(tested)}</p> : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {migrate.isPending ? (
            <p
              className="text-muted-foreground text-sm"
              role="status"
              data-slot="database-migrating"
            >
              {t.dbMigrating()}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!url.trim() || busy || test.isPending}
              onClick={runTest}
            >
              {test.isPending ? t.dbTesting() : t.dbTest()}
            </Button>
            <Button
              type="button"
              disabled={!canMigrate({ url, secretConfigured: data.secret_key_configured, busy })}
              onClick={() => void doMigrate()}
            >
              {t.dbMigrate()}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
