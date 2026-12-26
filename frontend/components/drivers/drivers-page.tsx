"use client";

import { UserRef } from "@/components/user-ref";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ExternalLink, HardDriveDownload, RefreshCcw } from "lucide-react";
import { Download, Trash2, Upload } from "@/components/icons/animated";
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
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { translate } from "@/i18n/runtime";
import { download } from "@/lib/api";
import type { DriversOverview, JdbcCatalogOut, JdbcDriverOut } from "@/lib/contracts.gen";
import {
  useDeleteDriver,
  useDefaultDriver,
  useActivateDriver,
  useDownloadDriver,
  useDrivers,
  useDriversRestart,
  useUploadDriver,
} from "@/lib/driver-hooks";
import {
  entryStatus,
  isDefaultDriver,
  restartPlan,
  STATE_BADGE,
  type EntryStatus,
} from "@/lib/drivers";
import { formatBytes, formatInstant } from "@/lib/format";

const t = (key: string, params?: Record<string, unknown>) =>
  translate(`common:drivers.${key}`, params);

const ENTRY_BADGE: Record<EntryStatus, "secondary" | "outline" | "destructive"> = {
  builtin: "secondary",
  active: "secondary",
  downloading: "outline",
  syncing: "outline",
  unconfirmed: "outline",
  pending_restart: "outline",
  failed: "destructive",
  missing: "destructive",
  sync_failed: "destructive",
};

const fail = (error: Error) => toast.error(error.message);

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className="text-sm break-all">{children}</span>
    </div>
  );
}

function CurrentDriver({ driver, usingDefault }: { driver: JdbcDriverOut; usingDefault: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Detail label={t("field.file")}>{driver.filename}</Detail>
      <Detail label={t("field.version")}>{driver.version || "—"}</Detail>
      <Detail label={t("field.class")}>
        <code className="text-xs">{driver.driver_class}</code>
      </Detail>
      <Detail label={t("field.size")}>{formatBytes(driver.size)}</Detail>
      <Detail label={t("field.source")}>
        {usingDefault ? (
          t("source.default")
        ) : driver.created_by === "system:bundled" ? (
          t("source.bundled")
        ) : (
          <>
            {t(`source.${driver.source}`)} · <UserRef id={driver.created_by} />
          </>
        )}{" "}
        · {formatInstant(driver.created_at)}
      </Detail>
      <Detail label={t("field.sha256")}>
        <code className="text-xs" title={driver.sha256 ?? ""}>
          {driver.sha256?.slice(0, 16)}…
        </code>
      </Detail>
      <div className="sm:col-span-2 lg:col-span-3">
        <Detail label={t("field.path")}>
          <code className="bg-muted rounded px-1.5 py-0.5 text-xs" data-testid="driver-path">
            {driver.path}
          </code>
        </Detail>
      </div>
    </div>
  );
}

function DriverCard({ entry }: { entry: JdbcCatalogOut }) {
  const status = entryStatus(entry);
  const upload = useUploadDriver();
  const fetchDriver = useDownloadDriver();
  const remove = useDeleteDriver();
  const useDefault = useDefaultDriver();
  const activate = useActivateDriver();
  const restart = useDriversRestart();
  const saveFile = useMutation({
    mutationFn: (driver: JdbcDriverOut) =>
      download(`/admin/drivers/jdbc/${driver.id}/file`, driver.filename),
    onError: fail,
  });
  const input = useRef<HTMLInputElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const usingDefault = isDefaultDriver(entry);
  const savedVersions = entry.available_versions ?? [];
  const hasOtherVersions = savedVersions.some((version) => version.id !== entry.current?.id);
  const busy =
    upload.isPending ||
    fetchDriver.isPending ||
    useDefault.isPending ||
    activate.isPending ||
    remove.isPending ||
    restart.isPending ||
    status === "downloading";

  return (
    <section
      className="flex flex-col gap-3 rounded-md border p-4"
      data-testid="driver-card"
      data-driver={entry.id}
      data-status={status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{entry.label}</h3>
        <Badge variant={ENTRY_BADGE[status]}>{t(`status.${status}`)}</Badge>
        <span className="text-muted-foreground text-xs">
          {t("kinds", { kinds: entry.kinds.join(" / ") })}
        </span>
      </div>

      {entry.builtin ? (
        <p className="text-muted-foreground text-sm">{t("builtin")}</p>
      ) : (
        <>
          {entry.current ? (
            <CurrentDriver driver={entry.current} usingDefault={usingDefault} />
          ) : (
            <p className="text-muted-foreground text-sm">
              {entry.default_driver
                ? t("missingDefault")
                : entry.downloadable
                  ? t("missingDownloadable")
                  : t("missingUploadOnly")}
            </p>
          )}

          {entry.default_driver && (
            <p className="text-muted-foreground text-sm">
              {t("defaultAvailable", { version: entry.default_driver.version })}
            </p>
          )}
          {entry.default_error && (
            <Alert variant="destructive">
              <AlertDescription>
                {t("defaultUnavailable", { error: entry.default_error })}
              </AlertDescription>
            </Alert>
          )}

          {entry.pending?.status === "downloading" && (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <Spinner /> {t("downloading", { version: entry.download_version })}
            </p>
          )}
          {entry.pending?.status === "failed" && (
            <div className="text-destructive flex flex-col gap-1 text-sm" role="alert">
              <span>{t("downloadFailed", { error: entry.pending.error })}</span>
              {entry.download_url && (
                <a
                  className="text-primary inline-flex items-center gap-1 text-xs hover:underline"
                  href={entry.download_url}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {t("manualDownload")} <ExternalLink className="size-3" />
                </a>
              )}
            </div>
          )}
          {status === "unconfirmed" && (
            <p className="text-muted-foreground text-sm">{t("unconfirmed")}</p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {entry.default_driver && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy || usingDefault}
                title={usingDefault ? t("defaultSelected") : undefined}
                aria-label={t("useDefault")}
                aria-busy={useDefault.isPending}
                onClick={() =>
                  useDefault.mutate(entry.id, {
                    onSuccess: () => toast.success(t("versionSelected")),
                    onError: fail,
                  })
                }
              >
                {useDefault.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RefreshCcw data-icon="inline-start" />
                )}{" "}
                {t("useDefault")}
              </Button>
            )}
            {hasOtherVersions && (
              <Select
                value={entry.current?.id ?? ""}
                disabled={busy}
                onValueChange={(id) => {
                  if (id !== entry.current?.id)
                    activate.mutate(id, {
                      onSuccess: () => toast.success(t("versionSelected")),
                      onError: fail,
                    });
                }}
              >
                <SelectTrigger
                  className="w-full sm:w-72"
                  aria-label={t("selectVersion")}
                  aria-busy={activate.isPending}
                >
                  {activate.isPending && <Spinner data-icon="inline-start" aria-hidden />}
                  <SelectValue placeholder={t("selectVersion")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {savedVersions.map((version) => (
                      <SelectItem key={version.id} value={version.id}>
                        {version.version || "—"} · {version.filename}
                        {entry.default_driver?.sha256 === version.sha256 && ` · ${t("defaultTag")}`}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
            {entry.downloadable && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => fetchDriver.mutate(entry.id, { onError: fail })}
              >
                <HardDriveDownload /> {t("download", { version: entry.download_version })}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {upload.isPending ? <Spinner /> : <Upload />}{" "}
              {entry.current ? t("replace") : t("upload")}
            </Button>
            <input
              ref={input}
              type="file"
              accept=".jar,application/java-archive"
              className="hidden"
              data-testid={`driver-upload-${entry.id}`}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                upload.mutate(file, {
                  onSuccess: (row) =>
                    row.driver === entry.id
                      ? toast.success(t("uploaded"))
                      : toast.success(t("uploadedOther", { driver: row.driver })),
                  onError: fail,
                });
              }}
            />
            {entry.current && (
              <Button
                size="sm"
                variant="ghost"
                disabled={saveFile.isPending}
                aria-busy={saveFile.isPending}
                onClick={() => entry.current && saveFile.mutate(entry.current)}
              >
                {saveFile.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Download data-icon="inline-start" />
                )}{" "}
                {t("saveFile")}
              </Button>
            )}
            {entry.current && (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 /> {t("delete")}
              </Button>
            )}
            {!entry.downloadable && entry.help_url && (
              <a
                className="text-primary inline-flex items-center gap-1 text-xs hover:underline"
                href={entry.help_url}
                target="_blank"
                rel="noreferrer noopener"
              >
                {t("officialPage")} <ExternalLink className="size-3" />
              </a>
            )}
          </div>

          {entry.needs_restart && (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {t("needsRestart")}
              <Button
                size="sm"
                variant="outline"
                className="ml-auto"
                disabled={busy}
                onClick={() =>
                  restart.mutate(restartPlan(entry), {
                    onSuccess: () => toast.success(t("restartStarted")),
                    onError: fail,
                  })
                }
              >
                <RefreshCcw /> {t("rollingRestart")}
              </Button>
            </div>
          )}

          {entry.instances.length === 0 ? (
            <p className="text-muted-foreground text-xs">{t("noInstances")}</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("col.instance")}</TableHead>
                    <TableHead>{t("col.state")}</TableHead>
                    <TableHead>{t("col.loaded")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entry.instances.map((item) => (
                    <TableRow
                      key={item.instance}
                      data-instance={item.instance}
                      data-state={item.state}
                    >
                      <TableCell className="text-sm">{item.instance}</TableCell>
                      <TableCell className="whitespace-normal">
                        <Badge variant={STATE_BADGE[item.state]}>{t(`state.${item.state}`)}</Badge>
                        {item.message && (
                          <p className="text-destructive mt-1 max-w-md text-xs break-all">
                            {item.message}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs">
                        {item.loaded
                          ? `${item.loaded.slice(0, item.loaded.indexOf("__") + 14)}…`
                          : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteTitle", { name: entry.label })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("deleteBody", { kinds: entry.kinds.join(" / ") })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{translate("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={() => entry.current && remove.mutate(entry.current.id, { onError: fail })}
            >
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function PlatformDrivers({ data }: { data: DriversOverview }) {
  const oracle = data.oracle;
  return (
    <section className="flex flex-col gap-3" data-testid="platform-drivers">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-base font-medium">{t("platform.title")}</h2>
        <p className="text-muted-foreground text-sm">{t("platform.description")}</p>
      </div>
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("platform.col.kind")}</TableHead>
              <TableHead>{t("platform.col.package")}</TableHead>
              <TableHead>{t("platform.col.version")}</TableHead>
              <TableHead>{t("platform.col.path")}</TableHead>
              <TableHead>{t("platform.col.status")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.platform.map((item) => (
              <TableRow key={item.kind} data-kind={item.kind}>
                <TableCell className="text-sm">{item.label}</TableCell>
                <TableCell className="text-sm whitespace-normal">
                  {item.package || "—"}
                  {item.module && item.module !== item.package && (
                    <span className="text-muted-foreground text-xs"> · {item.module}</span>
                  )}
                </TableCell>
                <TableCell className="text-sm tabular-nums">{item.version || "—"}</TableCell>
                <TableCell className="text-muted-foreground min-w-72 text-xs break-all whitespace-normal">
                  {item.path || "—"}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <Badge variant={item.installed ? "secondary" : "destructive"}>
                    {item.installed ? t("platform.installed") : t("platform.notInstalled")}
                  </Badge>
                  {item.error && (
                    <p className="text-destructive mt-1 max-w-xs text-xs break-all">{item.error}</p>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div
        className="text-muted-foreground flex flex-col gap-1 text-xs"
        data-testid="oracle-client"
      >
        <span>
          {t("oracle.title")}：
          {oracle.mode === "thick"
            ? t("oracle.thick", { version: oracle.version })
            : t("oracle.thin")}
          {oracle.lib_dir && ` · ${t("oracle.dir", { dir: oracle.lib_dir })}`}
        </span>
        {oracle.error && <span className="text-destructive">{oracle.error}</span>}
        <span>{t("oracle.hint")}</span>
      </div>
    </section>
  );
}


export default function DriversPage() {
  const drivers = useDrivers();
  if (drivers.error) return <p className="text-destructive text-sm">{drivers.error.message}</p>;
  if (!drivers.data) return <Skeleton className="h-64 w-full" />;
  return (
    <div className="flex flex-col gap-6" data-testid="drivers-page">
      <div className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">{t("title")}</h1>
        <p className="text-muted-foreground text-sm">{t("description")}</p>
      </div>
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-base font-medium">{t("direct.title")}</h2>
          <p className="text-muted-foreground text-sm">
            {t("direct.description", { dir: drivers.data.jar_dir })}
          </p>
        </div>
        {drivers.data.jdbc.map((entry) => (
          <DriverCard key={entry.id} entry={entry} />
        ))}
      </section>
      <PlatformDrivers data={drivers.data} />
    </div>
  );
}
