"use client";

















import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AlertPicker } from "@/components/tasks/alert-channels";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import type { TaskPlanPreview, TaskSchedule, TaskScheduleSave } from "@/lib/contracts.gen";
import { useDatasetCollections } from "@/lib/hooks";
import { fromCron, pad, toCron, type Frequency } from "@/lib/task-frequency";
import { extraTables, keptTables, tasksPath, useTaskSchedules, weekdayLabel } from "@/lib/tasks";

const ZONES = ["Asia/Shanghai", "UTC"];

export function ScheduleDialog({
  spaceId,
  collectionId,
  environmentId,
  tables = [],
  onClose,
}: {
  spaceId: string;
  onClose: () => void;
} & (
  | { collectionId: string; environmentId?: undefined; tables: { id: string; name: string }[] }
  | { environmentId: string; collectionId?: undefined; tables?: undefined }
)) {
  useLocale();
  const client = useQueryClient();
  const schedules = useTaskSchedules(spaceId);
  const kind = environmentId ? "environment" : "dataset";
  const targetId = (environmentId ?? collectionId)!;
  const current = schedules.data?.find((s) => s.kind === kind && s.target_id === targetId);
  if (schedules.isLoading) return null;
  return (
    <Form
      key={current?.id ?? "new"}
      spaceId={spaceId}
      kind={kind}
      targetId={targetId}
      tables={tables}
      current={current}
      others={(schedules.data ?? []).filter((s) => s.id !== current?.id)}
      onClose={onClose}
      onSaved={() => void client.invalidateQueries({ queryKey: ["task-schedules", spaceId] })}
    />
  );
}

function Form({
  spaceId,
  kind,
  targetId,
  tables,
  current,
  others,
  onClose,
  onSaved,
}: {
  spaceId: string;
  kind: "dataset" | "environment";
  targetId: string;
  tables: { id: string; name: string }[];
  current: TaskSchedule | undefined;
  others: TaskSchedule[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const names = useDatasetNames();
  const dataset = kind === "dataset";
  const collectionId = targetId;
  const [freq, setFreqState] = useState<Frequency>(
    current ? fromCron(current.cron) : { kind: "daily", hour: 2, minute: 0 },
  );
  const [freqTouched, setFreqTouched] = useState(false);
  const setFreq = (f: Frequency) => {
    setFreqState(f);
    setFreqTouched(true);
  };
  const [zone, setZone] = useState(current?.timezone ?? "Asia/Shanghai");
  const [mode, setMode] = useState<"cron" | "upstream">(current?.trigger_mode ?? "cron");
  const [intervalMinutes, setIntervalMinutes] = useState(
    Math.round((current?.min_interval_seconds ?? 600) / 60),
  );
  const upstream = dataset && mode === "upstream";
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(keptTables(current?.tables ?? [], tables)),
  );
  const [withUpstream, setWithUpstream] = useState(current?.with_upstream ?? true);
  const [after, setAfter] = useState<Set<string>>(new Set(current?.after ?? []));
  const [enabled, setEnabled] = useState(current?.enabled ?? true);
  const [retryMax, setRetryMax] = useState(current?.retry_max ?? 0);
  const [retryMinutes, setRetryMinutes] = useState(
    Math.round((current?.retry_interval_seconds ?? 300) / 60),
  );
  const [timeoutHours, setTimeoutHours] = useState(
    Math.round(((current?.timeout_seconds ?? 21600) / 3600) * 10) / 10,
  );
  const [channelIds, setChannelIds] = useState<string[]>(current?.channel_ids ?? []);
  const [staleHours, setStaleHours] = useState<number | null>(current?.stale_after_hours ?? null);
  const [busy, setBusy] = useState(false);

  const previewBody = useMemo(
    () => ({
      collection_id: collectionId,
      tables: [...picked].sort(),
      with_upstream: withUpstream,
      after: [...after].sort(),
    }),
    [collectionId, picked, withUpstream, after],
  );
  const preview = useQuery({
    queryKey: ["task-preview", spaceId, previewBody],

    enabled: dataset,
    queryFn: ({ signal }) =>
      api.post<TaskPlanPreview>(tasksPath(spaceId, "/preview"), previewBody, signal),
  });

  const cron = upstream
    ? ""
    : current && !freqTouched && current.trigger_mode !== "upstream"
      ? current.cron
      : toCron(freq);
  const body: TaskScheduleSave = {
    cron,
    trigger_mode: upstream ? "upstream" : "cron",
    min_interval_seconds: Math.min(86400, Math.max(60, intervalMinutes * 60)),
    timezone: zone,
    tables: dataset ? [...picked] : [],
    enabled,
    retry_max: retryMax,
    retry_interval_seconds: Math.max(10, retryMinutes * 60),
    timeout_seconds: Math.max(60, Math.round(timeoutHours * 3600)),
    with_upstream: withUpstream,
    after: [...after],
    channel_ids: channelIds,
    stale_after_hours: staleHours,
  };
  const path = tasksPath(
    spaceId,
    dataset
      ? `/datasets/${encodeURIComponent(targetId)}/schedule`
      : `/environments/${encodeURIComponent(targetId)}/schedule`,
  );

  async function save() {
    setBusy(true);
    try {
      await api.put<TaskSchedule>(path, body);
      onSaved();
      toast.success(translate("host:m_03a2964ef79b"));
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirmDialog({
      title: translate("host:m_9269a3ae53cf"),
      description: translate("host:m_10a1236a5425"),
      confirmLabel: translate("host:m_2f9daa828907"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(path);
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const label = (id: string | null | undefined) => (id ? (names.get(id) ?? id) : "");
  const planned = (preview.data?.nodes ?? []).filter(
    (n) => n.kind === "dataset" || n.kind === "workflow",
  );
  const checked = preview.data?.unchecked_upstreams ?? [];
  const watch = preview.data?.watch ?? [];
  const tableName = (id: string) => tables.find((t) => t.id === id)?.name ?? id;
  const nothingToWatch = upstream && !preview.isLoading && watch.length === 0;

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
        data-testid="schedule-dialog"
      >
        <DialogHeader>
          <DialogTitle>{translate("host:m_f91c41034a0c")}</DialogTitle>
          <DialogDescription>
            {dataset ? (
              label(collectionId)
            ) : (
              <>
                {translate("host:m_2cf1808491ee")}
                <span className="block text-xs">{translate("host:m_abf690f9ae5e")}</span>
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 text-sm">
          {dataset && (
            <div className="grid grid-cols-[6rem_1fr] items-center gap-2">
              <Label>{translate("host:m_3c7b79b73494")}</Label>
              <Select value={mode} onValueChange={(v) => setMode(v as "cron" | "upstream")}>
                <SelectTrigger aria-label={translate("host:m_3c7b79b73494")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cron">{translate("host:m_5f622df4ed56")}</SelectItem>
                  <SelectItem value="upstream">{translate("host:m_a2810ee75949")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          {upstream ? (
            <div className="grid gap-1">
              <NumberField
                label={translate("host:m_94b0d3561f45")}
                value={intervalMinutes}
                min={1}
                max={1440}
                onChange={setIntervalMinutes}
              />
              <span className="text-muted-foreground text-xs">
                {translate("host:m_290bd1fd4c3e")}
              </span>
            </div>
          ) : (
            <FrequencyField value={freq} onChange={setFreq} />
          )}
          <div className={upstream ? "hidden" : "grid grid-cols-[6rem_1fr] items-center gap-2"}>
            <Label>{translate("host:m_b5d72c5c00f2")}</Label>
            <Select value={zone} onValueChange={setZone}>
              <SelectTrigger aria-label={translate("host:m_b5d72c5c00f2")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([...ZONES, zone])].map((z) => (
                  <SelectItem key={z} value={z}>
                    {z}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {dataset && tables.length > 1 && (
            <fieldset className="grid gap-1.5">
              <legend className="text-muted-foreground mb-1 text-xs">
                {translate("host:m_48fc1e02c972")}
              </legend>
              {tables.map((t) => (
                <label key={t.id} className="flex items-center gap-2">
                  <Checkbox
                    checked={picked.has(t.id)}
                    onCheckedChange={(on) => {
                      const next = new Set(picked);
                      if (on) next.add(t.id);
                      else next.delete(t.id);
                      setPicked(next);
                    }}
                  />
                  {t.name}
                </label>
              ))}
            </fieldset>
          )}
          {dataset && (
            <label className="flex items-center justify-between gap-3">
              <span>
                {translate("host:m_6af0d8e6bbe6")}
                <span className="text-muted-foreground block text-xs">
                  {translate("host:m_f6299b0f613d")}
                </span>
              </span>
              <Switch checked={withUpstream} onCheckedChange={setWithUpstream} />
            </label>
          )}
          {dataset && others.length > 0 && (
            <fieldset className="grid gap-1.5">
              <legend className="text-muted-foreground mb-1 text-xs">
                {translate("host:m_91911d813b1d")}
              </legend>
              {others.map((s) => (
                <label key={s.id} className="flex items-center gap-2">
                  <Checkbox
                    checked={after.has(s.id)}
                    onCheckedChange={(on) => {
                      const next = new Set(after);
                      if (on) next.add(s.id);
                      else next.delete(s.id);
                      setAfter(next);
                    }}
                  />
                  {s.kind === "environment" ? translate("host:m_2cf1808491ee") : label(s.target_id)}
                </label>
              ))}
            </fieldset>
          )}
          <div className="grid grid-cols-3 gap-2">
            <NumberField
              label={translate("host:m_696303d9c413")}
              value={retryMax}
              min={0}
              max={10}
              onChange={setRetryMax}
            />
            <NumberField
              label={translate("host:m_18af9069843b")}
              value={retryMinutes}
              min={1}
              max={1440}
              onChange={setRetryMinutes}
            />
            <NumberField
              label={translate("host:m_5cc3e6a3744e")}
              value={timeoutHours}
              min={0.1}
              max={168}
              step={0.5}
              onChange={setTimeoutHours}
            />
          </div>
          <AlertPicker
            spaceId={spaceId}
            channelIds={channelIds}
            onChannels={setChannelIds}
            staleHours={staleHours}
            onStaleHours={setStaleHours}
          />
          <label className="flex items-center justify-between gap-3">
            <span>{translate("host:m_f4f0ead1116b")}</span>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
          {dataset && (
            <section className="bg-muted/40 rounded-md p-3" data-testid="schedule-preview">
              <div className="mb-1 font-medium">{translate("host:m_e2a24008c2d6")}</div>
              {preview.isLoading ? (
                <div className="text-muted-foreground text-xs">
                  {translate("host:m_48f4c0873a33")}
                </div>
              ) : preview.data?.cycle?.length ? (
                <div className="text-destructive text-xs">
                  {(preview.data.notes ?? []).join("；")}
                </div>
              ) : (
                <ol className="list-decimal pl-5">
                  {planned.map((n) => (
                    <li key={n.key} data-kind={n.kind}>
                      {n.kind === "workflow"
                        ? translate("host:m_6cffbf5e4c64", { v0: n.target_id ?? "" })
                        : label(n.target_id)}
                      {n.kind === "dataset" && Object.keys(n.added ?? {}).length > 0 && (
                        <span
                          className="text-muted-foreground block text-xs"
                          data-testid="preview-added"
                        >
                          {translate("host:m_f7f9fcd3a4a4", {
                            v0: extraTables(
                              n.added,
                              n.target_id === collectionId ? tableName : undefined,
                            ),
                          })}
                        </span>
                      )}
                    </li>
                  ))}
                  <li>{translate("host:m_985c75ebfe40")}</li>
                </ol>
              )}
              {upstream && (
                <div
                  className={
                    nothingToWatch
                      ? "text-destructive mt-2 text-xs"
                      : "text-muted-foreground mt-2 text-xs"
                  }
                  data-testid="preview-watch"
                >
                  {nothingToWatch
                    ? translate("host:m_b920f638b257")
                    : translate("host:m_c2aaaca34f60", { v0: watch.join("、") })}
                </div>
              )}
              {checked.length > 0 && (
                <div className="text-muted-foreground mt-2 text-xs">
                  {translate("host:m_d0c4f3a14cc7")}
                  {checked.map(label).join("、")}
                </div>
              )}
            </section>
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <div>
            {current && (
              <Button variant="ghost" className="text-destructive" disabled={busy} onClick={remove}>
                {translate("host:m_2f9daa828907")}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {translate("host:m_2cd0f3be8738")}
            </Button>
            <Button
              disabled={
                busy ||
                (!upstream && !cron) ||
                nothingToWatch ||
                (dataset && Boolean(preview.data?.cycle?.length))
              }
              onClick={save}
            >
              {translate("host:m_a3030bf8f16d")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="grid gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
      />
    </label>
  );
}

function FrequencyField({
  value,
  onChange,
}: {
  value: Frequency;
  onChange: (f: Frequency) => void;
}) {
  const time =
    value.kind === "daily" || value.kind === "weekly" || value.kind === "monthly"
      ? `${pad(value.hour)}:${pad(value.minute)}`
      : "02:00";
  const [hour, minute] = time.split(":").map(Number);
  const setKind = (kind: Frequency["kind"]) => {
    if (kind === "daily") onChange({ kind, hour, minute });
    else if (kind === "weekly") onChange({ kind, weekday: 1, hour, minute });
    else if (kind === "monthly") onChange({ kind, day: 1, hour, minute });
    else if (kind === "hours") onChange({ kind, every: 6, minute: 0 });
    else onChange({ kind, cron: toCron(value) });
  };
  const setTime = (text: string) => {
    const [h, m] = text.split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return;
    if (value.kind === "daily" || value.kind === "weekly" || value.kind === "monthly")
      onChange({ ...value, hour: h, minute: m });
  };
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-[6rem_1fr] items-center gap-2">
        <Label>{translate("host:m_98cbdc548557")}</Label>
        <Select value={value.kind} onValueChange={(k) => setKind(k as Frequency["kind"])}>
          <SelectTrigger aria-label={translate("host:m_98cbdc548557")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="daily">{translate("host:m_eea1694c235b")}</SelectItem>
            <SelectItem value="weekly">{translate("host:m_92845d3b531d")}</SelectItem>
            <SelectItem value="monthly">{translate("host:m_68b21af949de")}</SelectItem>
            <SelectItem value="hours">{translate("host:m_f3a953627f3e")}</SelectItem>
            <SelectItem value="custom">{translate("host:m_bf56c5d6775c")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-[6rem_1fr] items-center gap-2">
        <span />
        <div className="flex flex-wrap items-center gap-2">
          {value.kind === "weekly" && (
            <Select
              value={String(value.weekday)}
              onValueChange={(d) => onChange({ ...value, weekday: Number(d) })}
            >
              <SelectTrigger className="w-28" aria-label={translate("host:m_c398134d7d1f")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {weekdayLabel(d)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {value.kind === "monthly" && (
            <Input
              type="number"
              className="w-24"
              aria-label={translate("host:m_9ef05fb557f5")}
              min={1}
              max={31}
              value={value.day}
              onChange={(e) => {
                const day = Number(e.target.value);
                if (day >= 1 && day <= 31) onChange({ ...value, day });
              }}
            />
          )}
          {value.kind === "monthly" && value.day >= 29 && (

            <span className="text-muted-foreground text-xs">
              {translate("host:m_7e851d12e072")}
            </span>
          )}
          {value.kind === "hours" && (
            <>
              <span>{translate("host:m_d8b82d5765fa")}</span>
              <Input
                type="number"
                className="w-20"
                aria-label={translate("host:m_4571310d8e96")}
                min={1}
                max={23}
                value={value.every}
                onChange={(e) => {
                  const every = Number(e.target.value);
                  if (every >= 1 && every <= 23) onChange({ ...value, every });
                }}
              />
              <span>{translate("host:m_9e9581b0c411")}</span>
              <Input
                type="number"
                className="w-20"
                aria-label={translate("host:m_d79dc2e3ff5d")}
                min={0}
                max={59}
                value={value.minute}
                onChange={(e) => {
                  const minute = Number(e.target.value);
                  if (minute >= 0 && minute <= 59) onChange({ ...value, minute });
                }}
              />
            </>
          )}
          {value.kind === "custom" ? (
            <Input
              aria-label="cron"
              className="font-mono"
              value={value.cron}
              maxLength={100}
              spellCheck={false}
              placeholder="0 2 * * *"
              onChange={(e) => onChange({ kind: "custom", cron: e.target.value })}
            />
          ) : (
            value.kind !== "hours" && (
              <Input
                type="time"
                className="w-32"
                aria-label={translate("host:m_8b6ff498515b")}
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            )
          )}
        </div>
      </div>
      {value.kind === "custom" && (
        <p className="text-muted-foreground text-xs">{translate("host:m_24025e33b35f")}</p>
      )}
    </div>
  );
}

export function useDatasetNames(): Map<string, string> {
  const list = useDatasetCollections();
  return useMemo(
    () => new Map((list.data ?? []).map((c) => [c.draft.id, c.draft.name || c.draft.id])),
    [list.data],
  );
}
