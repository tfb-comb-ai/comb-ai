"use client";

import { BarChart3, Share2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { useSpace } from "@/components/space-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { UserRef } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { AccessReport, EmbedShare, EmbedShareCreated } from "@/lib/contracts.gen";
import {
  createShare,
  embedUrl,
  fetchAccessReport,
  iframeSnippet,
  listShares,
  revokeShare,
} from "@/lib/report-access";
import { useResourceAccess } from "@/lib/authorization-hooks";
import { accessText } from "@/lib/report-access-text";

async function copy(text: string) {
  const t = accessText();
  try {
    await navigator.clipboard.writeText(text);
    toast.success(t.copied);
  } catch {
    toast.error(t.copyFailed);
  }
}

function CopyField({ label, value }: { label: string; value: string }) {
  const t = accessText();
  return (
    <div className="grid gap-1">
      <Label className="text-muted-foreground text-xs">{label}</Label>
      <div className="flex gap-2">
        <Input
          readOnly
          value={value}
          className="font-mono text-xs"
          onFocus={(e) => e.target.select()}
        />
        <Button size="sm" variant="outline" onClick={() => void copy(value)}>
          {t.copy}
        </Button>
      </div>
    </div>
  );
}

const fmtDate = (v: string | null | undefined) => (v ? new Date(v).toLocaleString() : "");

type ShareMode = "sharer" | "viewer";


const DEFAULT_DAYS: Record<ShareMode, string> = { sharer: "90", viewer: "" };
const DEFAULT_HIDE: Record<ShareMode, boolean> = { sharer: true, viewer: false };


export function ShareButton({
  spaceId,
  fileId,
  title,
}: {
  spaceId: string;
  fileId: string;
  title: string;
}) {
  useLocale();
  const t = accessText();
  const { current } = useSpace();

  const [byBefore, byAfter] = t.by("\u0001").split("\u0001");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ShareMode>("viewer");
  const [days, setDays] = useState<string>(DEFAULT_DAYS.viewer);
  const [daysTouched, setDaysTouched] = useState(false);
  const [hideSharer, setHideSharer] = useState(DEFAULT_HIDE.viewer);
  const [hideTouched, setHideTouched] = useState(false);
  const [origins, setOrigins] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<EmbedShareCreated | null>(null);
  const [shares, setShares] = useState<EmbedShare[]>([]);

  const reload = useCallback(
    () =>
      listShares(spaceId, fileId)
        .then(setShares)
        .catch(() => setShares([])),
    [spaceId, fileId],
  );
  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  async function submit() {
    setBusy(true);
    try {
      const share = await createShare(spaceId, fileId, {
        mode,

        expires_days: days ? Number(days) : null,
        hide_sharer: hideSharer,
        allowed_origins: mode === "sharer" ? origins.split(/\s+/).filter(Boolean) : [],
        note,
      });
      setCreated(share);
      toast.success(t.created);
      void reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    try {
      await revokeShare(spaceId, fileId, id);
      if (created?.id === id) setCreated(null);
      void reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  const url = created?.path ? embedUrl(created.path) : "";
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-slot="share-button">
        <Share2 /> {t.share}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setCreated(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t.shareTitle}</DialogTitle>
            <DialogDescription>{t.shareIntro}</DialogDescription>
          </DialogHeader>
          <RadioGroup
            value={mode}
            onValueChange={(v) => {
              const next = v as ShareMode;
              setMode(next);
              if (!daysTouched) setDays(DEFAULT_DAYS[next]);
              if (!hideTouched) setHideSharer(DEFAULT_HIDE[next]);
            }}
            className="gap-3"
          >
            {(["viewer", "sharer"] as const).map((m) => (
              <label
                key={m}
                htmlFor={`share-mode-${m}`}
                className="flex cursor-pointer gap-3 rounded-md border p-3"
              >
                <RadioGroupItem id={`share-mode-${m}`} value={m} className="mt-1" />
                <span className="grid gap-1">
                  <span className="text-sm font-medium">
                    {m === "sharer" ? t.modeSharer : t.modeViewer}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {m === "sharer" ? t.modeSharerHint : t.modeViewerHint}
                    {m === "sharer" && (
                      <span className="mt-0.5 block font-medium">{t.modeSharerNeedsEdit}</span>
                    )}
                  </span>
                </span>
              </label>
            ))}
          </RadioGroup>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor="share-expires">{t.expires}</Label>
              <select
                id="share-expires"
                className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                value={days}
                onChange={(e) => {
                  setDays(e.target.value);
                  setDaysTouched(true);
                }}
              >
                <option value="">{t.never}</option>
                {[7, 30, 90, 365].map((n) => (
                  <option key={n} value={String(n)}>
                    {t.days(n)}
                  </option>
                ))}
              </select>
              {mode === "sharer" && !days && (
                <span className="text-destructive text-xs" data-slot="share-never-warning">
                  {translate("host:m_b84d4fb0a9a4")}
                </span>
              )}
            </div>
            <div className="grid gap-1">
              <Label htmlFor="share-note">{t.note}</Label>
              <Input
                id="share-note"
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Switch
              id="share-hide-sharer"
              checked={hideSharer}
              onCheckedChange={(checked) => {
                setHideSharer(checked);
                setHideTouched(true);
              }}
              className="mt-0.5"
            />
            <span className="grid gap-0.5">
              <Label htmlFor="share-hide-sharer">{translate("host:m_244a8a25eceb")}</Label>
              <span className="text-muted-foreground text-xs">
                {translate("host:m_77c9cbe5df85")}
              </span>
            </span>
          </div>
          {mode === "sharer" && (
            <div className="grid gap-1">
              <Label htmlFor="share-origins">{t.origins}</Label>
              <Textarea
                id="share-origins"
                rows={2}
                value={origins}
                placeholder="https://intranet.example.com"
                onChange={(e) => setOrigins(e.target.value)}
              />
              <span className="text-muted-foreground text-xs">{t.originsHint}</span>
            </div>
          )}
          <div>
            <Button onClick={() => void submit()} disabled={busy}>
              {busy ? t.creating : t.create}
            </Button>
          </div>
          {created && url && (
            <div className="bg-muted/40 grid gap-3 rounded-md border p-3">
              {created.mode === "sharer" && (
                <p className="text-xs text-amber-700 dark:text-amber-400">{t.tokenOnce}</p>
              )}
              <CopyField label={t.link} value={url} />
              <CopyField label={t.iframe} value={iframeSnippet(url, title)} />
            </div>
          )}
          <div className="grid gap-2">
            <h4 className="text-sm font-medium">{t.existing}</h4>
            {shares.length === 0 && <p className="text-muted-foreground text-xs">{t.none}</p>}
            {shares.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs"
              >
                <Badge variant={s.active ? "default" : "outline"}>
                  {s.active ? t.active : s.revoked_at ? t.revoked : t.expired}
                </Badge>
                <span className="font-medium">
                  {s.mode === "sharer" ? t.modeSharer : t.modeViewer}
                </span>
                {s.mode === "sharer" && <span className="font-mono">…{s.token_hint}</span>}
                {s.note && <span>· {s.note}</span>}
                <span className="text-muted-foreground">
                  · {byBefore}
                  <UserRef
                    id={s.created_by}
                    name={s.created_by_name}
                    space={spaceId}
                    spacePerms={current?.id === spaceId ? current.permissions : undefined}
                  />
                  {byAfter} · {fmtDate(s.created_at)}
                  {s.expires_at ? ` · ${t.until(fmtDate(s.expires_at))}` : ""}
                </span>
                <span className="flex-1" />
                {s.mode === "viewer" && s.active && (
                  <Button size="xs" variant="ghost" onClick={() => void copy(embedUrl(s.path))}>
                    {t.copy}
                  </Button>
                )}
                {s.active && (
                  <Button size="xs" variant="ghost" onClick={() => void revoke(s.id)}>
                    {t.revoke}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CountTable({ title, rows }: { title: string; rows: AccessReport["by_source"] }) {
  const t = accessText();
  const max = Math.max(1, ...rows.map((r) => r.views));
  return (
    <div className="grid gap-1">
      <h4 className="text-sm font-medium">{title}</h4>
      {rows.length === 0 && <p className="text-muted-foreground text-xs">{t.noVisits}</p>}
      {rows.slice(0, 10).map((r) => (
        <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs">
          <div className="relative min-w-0 rounded-sm">
            <div
              className="bg-primary/10 absolute inset-y-0 left-0 rounded-sm"
              style={{ width: `${(r.views / max) * 100}%` }}
            />
            <span className="relative block truncate px-1.5 py-0.5" title={r.key}>
              {r.key}
            </span>
          </div>
          <span className="text-muted-foreground tabular-nums">
            {r.views} · {r.visitors}
          </span>
        </div>
      ))}
    </div>
  );
}


export function AccessLogButton({ spaceId, fileId }: { spaceId: string; fileId: string }) {
  useLocale();
  const t = accessText();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AccessReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setData(null);
    setError(null);
    fetchAccessReport(spaceId, fileId, days)
      .then((r) => alive && setData(r))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [open, days, spaceId, fileId]);

  const peak = useMemo(() => Math.max(1, ...(data?.daily ?? []).map((d) => d.views)), [data]);


  const access = useResourceAccess(spaceId, "report", fileId);
  if (!access.data?.allowed_actions.includes("audit")) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        data-slot="access-log-button"
      >
        <BarChart3 /> {t.accessLog}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t.logTitle}</DialogTitle>
            <DialogDescription className="flex gap-1">
              {[7, 30, 90].map((n) => (
                <Button
                  key={n}
                  size="xs"
                  variant={days === n ? "default" : "outline"}
                  onClick={() => setDays(n)}
                >
                  {t.range(n)}
                </Button>
              ))}
            </DialogDescription>
          </DialogHeader>
          {error && <p className="text-destructive text-sm">{error}</p>}
          {!data && !error && <p className="text-muted-foreground text-sm">{t.loading}</p>}
          {data && (
            <div className="grid gap-5">
              <div className="grid grid-cols-3 gap-3">
                {[
                  [t.views, String(data.views)],
                  [t.visitors, String(data.visitors)],
                  [t.lastView, data.last_view ? fmtDate(data.last_view) : "—"],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-md border p-3">
                    <div className="text-muted-foreground text-xs">{k}</div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">{v}</div>
                  </div>
                ))}
              </div>
              <div className="grid gap-1">
                <h4 className="text-sm font-medium">{t.daily}</h4>
                <div className="flex h-24 items-end gap-px" role="img" aria-label={t.daily}>
                  {data.daily.map((d) => (
                    <div
                      key={d.day}
                      className="bg-primary/70 hover:bg-primary min-w-0 flex-1 rounded-t-sm"
                      style={{
                        height: `${Math.max(d.views ? 4 : 1, (d.views / peak) * 100)}%`,
                        opacity: d.views ? 1 : 0.25,
                      }}
                      title={`${d.day}：${d.views} / ${d.visitors}`}
                    />
                  ))}
                </div>
                <div className="text-muted-foreground flex justify-between text-[11px] tabular-nums">
                  <span>{data.daily[0]?.day}</span>
                  <span>{data.daily[data.daily.length - 1]?.day}</span>
                </div>
              </div>
              <div className="grid gap-5 md:grid-cols-3">
                <CountTable title={t.byChannel} rows={data.by_channel} />
                <CountTable title={t.bySource} rows={data.by_source} />
                <CountTable title={t.byVisitor} rows={data.by_visitor} />
              </div>
              <div className="grid gap-1">
                <h4 className="text-sm font-medium">{t.recent}</h4>
                {data.recent.length === 0 ? (
                  <p className="text-muted-foreground text-xs">{t.noVisits}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-muted-foreground text-left">
                        <tr>
                          {[t.time, t.visitor, t.source, t.ip, t.device].map((h) => (
                            <th key={h} className="px-2 py-1 font-medium">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.recent.map((r, i) => (
                          <tr key={i} className="border-t">
                            <td className="px-2 py-1 whitespace-nowrap tabular-nums">
                              {fmtDate(r.occurred_at)}
                            </td>
                            <td className="px-2 py-1">{r.visitor}</td>
                            <td className="px-2 py-1">
                              {r.channel === "app" ? t.channelApp : t.channelEmbed}
                              {r.parent_origin ? ` · ${r.parent_origin}` : ""}
                            </td>
                            <td className="px-2 py-1 font-mono">{r.ip}</td>
                            <td className="px-2 py-1">{r.device}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
