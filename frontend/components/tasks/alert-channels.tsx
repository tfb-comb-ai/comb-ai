"use client";











import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import type {
  AlertChannel,
  AlertChannelList,
  AlertChannelSave,
  AlertDelivery,
  AlertTestResult,
} from "@/lib/contracts.gen";
import { formatTime, tasksPath } from "@/lib/tasks";

type Kind = AlertChannelSave["kind"];
const KINDS: Kind[] = ["feishu", "wecom", "dingtalk", "email"];


export const channelsPath = (spaceId: string | null, path = "") =>
  spaceId === null ? `/system/alert-channels${path}` : tasksPath(spaceId, `/channels${path}`);

const SYSTEM = "system";

export function useAlertChannels(spaceId: string | null | undefined) {
  return useQuery({
    queryKey: ["alert-channels", spaceId ?? SYSTEM],
    enabled: spaceId !== undefined,
    queryFn: ({ signal }) => api.get<AlertChannelList>(channelsPath(spaceId!), signal),
  });
}

export function kindLabel(kind: string): string {
  return (
    {
      feishu: translate("host:m_de2e961b317e"),
      wecom: translate("host:m_138ea7a858ce"),
      dingtalk: translate("host:m_5d8efec93c5d"),
      email: translate("host:m_3d708e8e8b1f"),
    }[kind] ?? kind
  );
}

function eventLabel(event: AlertDelivery["event"]): string {
  return {
    failure: translate("host:m_9344597efd49"),
    recovery: translate("host:m_9161dcfa6f5d"),
    skipping: translate("host:m_7db55a98c0e1"),
    stale: translate("host:m_1a6858956811"),
    heartbeat: translate("host:m_152fff0aac56"),
    heartbeat_ok: translate("host:m_311f0e9298cb"),
    delivery_failing: translate("host:m_5de5de32dc53"),
    test: translate("host:m_603afbad0a65"),
  }[event];
}

function target(channel: AlertChannel): string {
  if (channel.kind !== "email") return channel.url_hint ?? "—";

  return channel.recipients.length
    ? channel.recipients.join(", ")
    : translate("host:m_580403c20d34", { v0: channel.recipient_count });
}

export function AlertChannels({ spaceId }: { spaceId: string | null }) {
  useLocale();
  const client = useQueryClient();
  const listing = useAlertChannels(spaceId);
  const system = spaceId === null;
  const key = spaceId ?? SYSTEM;

  const own = system ? "global" : "space";
  const [editing, setEditing] = useState<AlertChannel | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const canEdit = listing.data?.can_edit ?? false;
  const deliveries = useQuery({
    queryKey: ["alert-deliveries", key],
    enabled: canEdit,
    queryFn: ({ signal }) =>
      api.get<AlertDelivery[]>(channelsPath(spaceId, "/deliveries?limit=30"), signal),
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["alert-channels", key] });
    void client.invalidateQueries({ queryKey: ["alert-deliveries", key] });
  };

  async function test(channel: AlertChannel) {
    setBusy(channel.id);
    try {
      const result = await api.post<AlertTestResult>(channelsPath(spaceId, `/${channel.id}/test`));
      if (result.ok) toast.success(translate("host:m_b9c7573c222a"));
      else toast.error(translate("host:m_21e2615f9d50", { v0: result.error ?? "" }));
      refresh();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(channel: AlertChannel) {
    const ok = await confirmDialog({
      title: translate("host:m_d301e61ea184", { v0: channel.name }),
      description: translate("host:m_f48c384cc7fa"),
      confirmLabel: translate("host:m_2f9daa828907"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(channel.id);
    try {
      await api.delete(channelsPath(spaceId, `/${channel.id}`));
      refresh();

      void client.invalidateQueries({
        queryKey: system ? ["task-schedules"] : ["task-schedules", spaceId],
      });
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const items = listing.data?.items ?? [];
  return (
    <div className="grid gap-4" data-testid="alert-channels">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          {system ? translate("host:m_10a709f87511") : translate("host:m_3750f7bb938f")}
        </p>
        {canEdit && (
          <Button size="sm" onClick={() => setEditing("new")}>
            {translate("host:m_ff047db3fe6d")}
          </Button>
        )}
      </div>
      {listing.data && !listing.data.email_available && (
        <p className="text-muted-foreground text-xs" data-testid="email-unavailable">
          {translate("host:m_40f0ec8a33ed")}
          {listing.data.email_unavailable_reason}
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-muted-foreground rounded-md border p-6 text-center text-sm">
          {listing.isLoading ? translate("host:m_4927a53bcc88") : translate("host:m_7935fe4f7d42")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                <TableHead>{translate("host:m_a28cf187c617")}</TableHead>
                <TableHead>{translate("host:m_60c7020e5cae")}</TableHead>
                <TableHead>{translate("host:m_c7ca79caf924")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((c) => (
                <TableRow key={c.id} data-testid="alert-channel-row">
                  <TableCell className="font-medium">
                    <span className="flex flex-wrap items-center gap-2">
                      {c.name}
                      {c.scope === "global" && !system && (
                        <Badge variant="secondary">{translate("host:m_63d6b47116de")}</Badge>
                      )}
                      {system && c.only_platform && (
                        <Badge variant="secondary">{translate("host:m_1e451fabdad5")}</Badge>
                      )}
                      {!c.enabled && (
                        <Badge variant="outline">{translate("host:m_a8c3698b5b8c")}</Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell>{kindLabel(c.kind)}</TableCell>
                  <TableCell className="text-muted-foreground max-w-[16rem] truncate text-xs">
                    {target(c)}
                    {c.secret_configured && ` · ${translate("host:m_b78820c413b5")}`}
                  </TableCell>
                  <TableCell className="text-xs">
                    {c.last_status
                      ? `${c.last_status === "ok" ? translate("host:m_053461ce86d2") : c.last_status === "failed" ? translate("host:m_28384d7afd2e") : translate("host:m_1044d32f25c2")} · ${formatTime(c.last_sent_at)}`
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {canEdit && c.scope === own && (
                      <span className="inline-flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy === c.id}
                          onClick={() => void test(c)}
                        >
                          {translate("host:m_a49d32136de1")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(c)}>
                          {translate("host:m_051836569928")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          disabled={busy === c.id}
                          onClick={() => void remove(c)}
                        >
                          {translate("host:m_2f9daa828907")}
                        </Button>
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {canEdit && (
        <section className="grid gap-2">
          <h2 className="text-sm font-medium">{translate("host:m_4e5154612da6")}</h2>
          {(deliveries.data ?? []).length === 0 ? (
            <p className="text-muted-foreground text-xs">{translate("host:m_74c13906d425")}</p>
          ) : (
            <ul className="grid gap-1 text-xs" data-testid="alert-deliveries">
              {deliveries.data!.map((d) => (
                <li key={d.id} className="flex flex-wrap gap-x-3 rounded border px-2 py-1">
                  <span className="text-muted-foreground">
                    {formatTime(d.sent_at ?? d.created_at)}
                  </span>
                  <span>{d.channel_name}</span>
                  <span>{eventLabel(d.event)}</span>
                  <span className={d.status === "failed" ? "text-destructive" : undefined}>
                    {d.status === "ok"
                      ? translate("host:m_053461ce86d2")
                      : d.status === "failed"
                        ? translate("host:m_28384d7afd2e")
                        : translate("host:m_1044d32f25c2")}
                    {d.attempt > 1 && ` · ${translate("host:m_47f4b43afb10", { v0: d.attempt })}`}
                  </span>
                  {d.error && <span className="text-destructive break-all">{d.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {editing && (
        <ChannelDialog
          spaceId={spaceId}
          system={system}
          channel={editing === "new" ? null : editing}
          emailAvailable={listing.data?.email_available ?? false}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ChannelDialog({
  spaceId,
  system,
  channel,
  emailAvailable,
  onClose,
  onSaved,
}: {
  spaceId: string | null;
  system: boolean;
  channel: AlertChannel | null;
  emailAvailable: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<Kind>(channel?.kind ?? "feishu");
  const [name, setName] = useState(channel?.name ?? "");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [recipients, setRecipients] = useState((channel?.recipients ?? []).join("\n"));
  const [enabled, setEnabled] = useState(channel?.enabled ?? true);
  const [onlyPlatform, setOnlyPlatform] = useState(channel?.only_platform ?? false);
  const [busy, setBusy] = useState(false);
  const webhook = kind !== "email";
  const signable = kind === "feishu" || kind === "dingtalk";

  async function save() {
    const body: AlertChannelSave = {
      kind,
      name: name.trim(),
      enabled,

      only_platform: system && onlyPlatform,
      url: webhook && url.trim() ? url.trim() : null,

      secret: signable ? (clearSecret ? "" : secret.trim() || null) : null,
      recipients: webhook
        ? []
        : recipients
            .split(/[\s,;，；]+/)
            .map((r) => r.trim())
            .filter(Boolean),
    };
    setBusy(true);
    try {
      if (channel) await api.put(channelsPath(spaceId, `/${channel.id}`), body);
      else await api.post(channelsPath(spaceId), body);
      toast.success(translate("host:m_1bd91a7d0c53"));
      onSaved();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg" data-testid="alert-channel-dialog">
        <DialogHeader>
          <DialogTitle>
            {channel ? translate("host:m_2cbce923b759") : translate("host:m_2be434f155f4")}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          <div className="grid gap-1">
            <Label>{translate("host:m_a28cf187c617")}</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as Kind)} disabled={!!channel}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((k) => (
                  <SelectItem key={k} value={k} disabled={k === "email" && !emailAvailable}>
                    {kindLabel(k)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="alert-name">{translate("host:m_d44e9b3d3b31")}</Label>
            <Input id="alert-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {webhook ? (
            <>
              <div className="grid gap-1">
                <Label htmlFor="alert-url">{translate("host:m_658c62655296")}</Label>
                <Input
                  id="alert-url"
                  value={url}
                  autoComplete="off"
                  placeholder={
                    channel?.url_configured
                      ? translate("host:m_41f579960c26", { v0: channel.url_hint ?? "" })
                      : "https://open.feishu.cn/open-apis/bot/v2/hook/…"
                  }
                  onChange={(e) => setUrl(e.target.value)}
                />
                <span className="text-muted-foreground text-xs">
                  {translate("host:m_f785b3a19683")}
                </span>
              </div>
              {signable && (
                <div className="grid gap-1">
                  <Label htmlFor="alert-secret">{translate("host:m_82de0d8ca51c")}</Label>
                  <Input
                    id="alert-secret"
                    type="password"
                    autoComplete="new-password"
                    value={secret}
                    disabled={clearSecret}
                    placeholder={channel?.secret_configured ? translate("host:m_28e22e00f506") : ""}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                  {channel?.secret_configured && (
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={clearSecret}
                        onChange={(e) => setClearSecret(e.target.checked)}
                      />
                      {translate("host:m_8ec72ecad034")}
                    </label>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="grid gap-1">
              <Label htmlFor="alert-recipients">{translate("host:m_5e067939fd68")}</Label>
              <Textarea
                id="alert-recipients"
                rows={3}
                value={recipients}
                onChange={(e) => setRecipients(e.target.value)}
              />
            </div>
          )}
          {system && (
            <label className="flex items-center justify-between gap-3">
              <span>
                {translate("host:m_320bf214b530")}
                <span className="text-muted-foreground block text-xs">
                  {translate("host:m_1b29f446160a")}
                </span>
              </span>
              <Switch
                checked={onlyPlatform}
                onCheckedChange={setOnlyPlatform}
                aria-label={translate("host:m_320bf214b530")}
              />
            </label>
          )}
          <label className="flex items-center justify-between gap-3">
            <span>{translate("host:m_f4f0ead1116b")}</span>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {translate("host:m_2cd0f3be8738")}
          </Button>
          <Button
            disabled={busy || !name.trim() || (webhook && !channel && !url.trim())}
            onClick={() => void save()}
          >
            {translate("host:m_a3030bf8f16d")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


export function AlertPicker({
  spaceId,
  channelIds,
  onChannels,
  staleHours,
  onStaleHours,
}: {
  spaceId: string;
  channelIds: string[];
  onChannels: (ids: string[]) => void;
  staleHours: number | null;
  onStaleHours: (hours: number | null) => void;
}) {
  const listing = useAlertChannels(spaceId);
  const items = (listing.data?.items ?? []).filter((c) => c.enabled || channelIds.includes(c.id));
  return (
    <fieldset className="grid gap-2" data-testid="schedule-alerts">
      <legend className="mb-1 font-medium">{translate("host:m_06730068dc78")}</legend>
      {items.length === 0 ? (
        <span className="text-muted-foreground text-xs">{translate("host:m_aa610cf8b82f")}</span>
      ) : (
        items.map((c) => (
          <label key={c.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={channelIds.includes(c.id)}
              onChange={(e) =>
                onChannels(
                  e.target.checked ? [...channelIds, c.id] : channelIds.filter((id) => id !== c.id),
                )
              }
            />
            {c.name}
            <span className="text-muted-foreground text-xs">{kindLabel(c.kind)}</span>
          </label>
        ))
      )}
      <label className="flex flex-wrap items-center gap-2">
        <input
          type="checkbox"
          checked={staleHours !== null}
          onChange={(e) => onStaleHours(e.target.checked ? 24 : null)}
        />
        {translate("host:m_a2e0be841cce")}
        <Input
          type="number"
          className="h-8 w-20"
          min={1}
          max={1440}
          disabled={staleHours === null}
          value={staleHours ?? 24}
          aria-label={translate("host:m_3b6fefc50feb")}
          onChange={(e) => {
            const n = Math.round(Number(e.target.value));
            if (Number.isFinite(n)) onStaleHours(Math.min(1440, Math.max(1, n)));
          }}
        />
        {translate("host:m_afcbb714e135")}
      </label>
    </fieldset>
  );
}
