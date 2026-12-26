"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Fragment, useState } from "react";
import { Save } from "lucide-react";
import { RefreshCw } from "@/components/icons/animated";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  useCubeInstances,
  useCubeUsage,
  useEngineLog,
  useLogRetention,
  useQueryLog,
  useSaveLogRetention,
} from "@/lib/cube-ops-hooks";
import { formatInstant, getDisplayTimezone } from "@/lib/format";
import { errorRate, fillDays, formatDuration, instanceLabel, todayIn } from "@/lib/system-status";

const Loading = () => <Skeleton className="h-32 w-full" />;
const Failed = ({ message }: { message: string }) => (
  <p className="text-destructive text-sm">{message}</p>
);


const MIN_LOG_DAYS = 180;

export function InstancesPanel() {
  const { locale: uiLocale } = useLocale();

  const q = useCubeInstances();
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{translate("host:m_cc43dc69ae08")}</CardTitle>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void q.refetch()}
          disabled={q.isFetching}
        >
          <RefreshCw /> {translate("host:m_7d7c2bef9466")}{" "}
        </Button>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <Failed message={q.error.message} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{translate("host:m_cc43dc69ae08")}</TableHead>
                <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                <TableHead>{translate("host:m_18045b8c40f1")}</TableHead>
                <TableHead>{translate("host:m_3b26ca9fcf00")}</TableHead>
                <TableHead>{translate("host:m_5043204c1d08")}</TableHead>
                <TableHead>p95</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((i) => (
                <TableRow key={i.instance}>
                  <TableCell>{instanceLabel(i.instance)}</TableCell>
                  <TableCell>
                    <Badge variant={i.ready ? "secondary" : "destructive"}>
                      {i.ready
                        ? translate("host:m_b073db9c0bd6")
                        : translate("host:m_460b3574e4bd")}
                    </Badge>
                  </TableCell>
                  <TableCell>{formatDuration(i.latency_ms ?? null)}</TableCell>
                  <TableCell>{i.calls_24h}</TableCell>
                  <TableCell>{errorRate(i.calls_24h ?? 0, i.errors_24h ?? 0)}</TableCell>
                  <TableCell>{formatDuration(i.p95_ms ?? null)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export function UsagePanel() {
  const { locale: uiLocale } = useLocale();

  const [days, setDays] = useState<1 | 7 | 30>(7);
  const q = useCubeUsage(days);
  const today = todayIn(getDisplayTimezone());
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const daily = q.data ? fillDays(q.data.daily, start, days) : [];
  const peak = Math.max(1, ...daily.map((d) => d.calls));
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{translate("host:m_7a2deb8a253a")}</CardTitle>
        <div className="flex gap-1">
          {([1, 7, 30] as const).map((d) => (
            <Button
              key={d}
              size="sm"
              variant={d === days ? "secondary" : "ghost"}
              onClick={() => setDays(d)}
            >
              {" "}
              {translate("host:m_03aeb7c768b4")} {d} {translate("host:m_49da61ceeea2")}{" "}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <Failed message={q.error.message} />
        ) : (
          <>
            <div className="flex flex-col gap-1">
              {daily.map((d) => (
                <div key={d.day} className="flex items-center gap-2 text-xs">
                  <span className="w-24 shrink-0 tabular-nums">{d.day}</span>
                  <div className="bg-muted h-3 flex-1 rounded">
                    <div
                      className="bg-primary h-3 rounded"
                      style={{ width: `${(d.calls / peak) * 100}%` }}
                    />
                  </div>
                  <span className="w-24 shrink-0 text-right tabular-nums">
                    {d.calls} {translate("host:m_1fdbb1a93a6f")} {errorRate(d.calls, d.errors)}
                  </span>
                </div>
              ))}
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{translate("host:m_c98e118e0a43")}</TableHead>
                  <TableHead>{translate("host:m_653b123c956d")}</TableHead>
                  <TableHead>{translate("host:m_0bc1fb72ae1b")}</TableHead>
                  <TableHead>p50</TableHead>
                  <TableHead>p95</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.models.map((m) => (
                  <TableRow key={m.model_id ?? "-"}>
                    <TableCell>{m.model_id ?? "—"}</TableCell>
                    <TableCell>{m.calls}</TableCell>
                    <TableCell>{m.errors}</TableCell>
                    <TableCell>{formatDuration(m.p50_ms)}</TableCell>
                    <TableCell>{formatDuration(m.p95_ms)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </CardContent>
    </Card>
  );
}

const STATUSES = ["", "ok", "error", "timeout", "unreachable"];

export function QueryLogPanel() {
  const { locale: uiLocale } = useLocale();

  const [status, setStatus] = useState("");
  const [trail, setTrail] = useState<number[]>([]);
  const before = trail.length ? trail[trail.length - 1] : null;
  const q = useQueryLog(status, before);
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{translate("host:m_6de4ddd1ac62")}</CardTitle>
        <div className="flex gap-1">
          {STATUSES.map((s) => (
            <Button
              key={s || "all"}
              size="sm"
              variant={s === status ? "secondary" : "ghost"}
              onClick={() => {
                setStatus(s);
                setTrail([]);
              }}
            >
              {s || translate("host:m_5c55a67935af")}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <Failed message={q.error.message} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{translate("host:m_8b6ff498515b")}</TableHead>
                  <TableHead>{translate("host:m_ed31fbb483ee")}</TableHead>
                  <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                  <TableHead>{translate("host:m_c98e118e0a43")}</TableHead>
                  <TableHead>{translate("host:m_cc43dc69ae08")}</TableHead>
                  <TableHead>{translate("host:m_6e6d6ddbb7c1")}</TableHead>
                  <TableHead>{translate("host:m_b64884b06989")}</TableHead>
                  <TableHead>{translate("host:m_e77e3d58b0dc")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.items.map((r) => (
                  <Fragment key={r.id}>
                    <TableRow className={r.error ? "border-b-0" : undefined}>
                      <TableCell>{formatInstant(r.occurred_at)}</TableCell>
                      <TableCell>{r.kind}</TableCell>
                      <TableCell>
                        <Badge variant={r.status === "ok" ? "secondary" : "destructive"}>
                          {r.status}
                        </Badge>
                      </TableCell>
                      <TableCell>{r.model_id ?? "—"}</TableCell>
                      <TableCell>{r.instance ? instanceLabel(r.instance) : "—"}</TableCell>
                      <TableCell className="max-w-64 truncate">
                        {[...r.metrics, ...r.dimensions].join("、") || "—"}
                      </TableCell>
                      <TableCell>{r.row_count}</TableCell>
                      <TableCell>{formatDuration(r.duration_ms)}</TableCell>
                    </TableRow>

                    {r.error && (
                      <TableRow data-testid="query-log-error" className="hover:bg-transparent">
                        <TableCell colSpan={8} className="pt-0 whitespace-normal">
                          <p
                            title={r.error}
                            className="text-destructive line-clamp-2 font-mono text-xs break-all"
                          >
                            {r.error}
                          </p>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            <Pager
              canBack={trail.length > 0}
              next={q.data.next_before_id}
              onBack={() => setTrail(trail.slice(0, -1))}
              onNext={(id) => setTrail([...trail, id])}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

const LEVELS = ["", "info", "warn", "error"];

export function EngineLogPanel() {
  const { locale: uiLocale } = useLocale();

  const [level, setLevel] = useState("");
  const [trail, setTrail] = useState<number[]>([]);
  const before = trail.length ? trail[trail.length - 1] : null;
  const q = useEngineLog(level, before);
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{translate("host:m_653be6d85195")}</CardTitle>
        <div className="flex gap-1">
          {LEVELS.map((l) => (
            <Button
              key={l || "all"}
              size="sm"
              variant={l === level ? "secondary" : "ghost"}
              onClick={() => {
                setLevel(l);
                setTrail([]);
              }}
            >
              {l || translate("host:m_5c55a67935af")}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <Failed message={q.error.message} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{translate("host:m_8b6ff498515b")}</TableHead>
                  <TableHead>{translate("host:m_3d9d02e83d39")}</TableHead>
                  <TableHead>{translate("host:m_c560201b331c")}</TableHead>
                  <TableHead>{translate("host:m_cc43dc69ae08")}</TableHead>
                  <TableHead>{translate("host:m_e77e3d58b0dc")}</TableHead>
                  <TableHead>{translate("host:m_9d6195e1dd11")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{formatInstant(r.occurred_at)}</TableCell>
                    <TableCell>
                      <Badge variant={r.level === "error" ? "destructive" : "secondary"}>
                        {r.level}
                      </Badge>
                    </TableCell>
                    <TableCell>{r.message}</TableCell>
                    <TableCell>{r.instance}</TableCell>
                    <TableCell>{formatDuration(r.duration_ms)}</TableCell>
                    <TableCell className="max-w-72 truncate">
                      {String(r.detail.error ?? r.detail.warning ?? "—")}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pager
              canBack={trail.length > 0}
              next={q.data.next_before_id}
              onBack={() => setTrail(trail.slice(0, -1))}
              onNext={(id) => setTrail([...trail, id])}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Pager({
  canBack,
  next,
  onBack,
  onNext,
}: {
  canBack: boolean;
  next: number | null | undefined;
  onBack: () => void;
  onNext: (id: number) => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="flex justify-end gap-2">
      <Button size="sm" variant="outline" disabled={!canBack} onClick={onBack}>
        {" "}
        {translate("host:m_c9b9ae7a6144")}{" "}
      </Button>
      <Button size="sm" variant="outline" disabled={!next} onClick={() => next && onNext(next)}>
        {" "}
        {translate("host:m_8a8542f69648")}{" "}
      </Button>
    </div>
  );
}

type RetentionKey =
  "query_log_days" | "cube_log_days" | "perf_record_days" | "mcp_log_days" | "cleanup_hour";

export function RetentionPanel() {
  const { locale: uiLocale } = useLocale();

  const q = useLogRetention();
  const save = useSaveLogRetention();
  const [draft, setDraft] = useState<Record<string, string>>({});
  if (q.isPending) return <Loading />;
  if (q.error) return <Failed message={q.error.message} />;

  const value = (key: RetentionKey) => draft[key] ?? String(q.data[key] ?? MIN_LOG_DAYS);
  const submit = () =>
    save.mutate(
      {
        query_log_days: Number(value("query_log_days")),
        cube_log_days: Number(value("cube_log_days")),
        perf_record_days: Number(value("perf_record_days")),
        mcp_log_days: Number(value("mcp_log_days")),
        cleanup_hour: Number(value("cleanup_hour")),
      },
      {
        onSuccess: () => {
          setDraft({});
          toast.success(translate("host:m_1bd91a7d0c53"));
        },
        onError: (e) => toast.error(e.message),
      },
    );
  const field = (key: RetentionKey, label: string) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={key}>{label}</Label>
      <Input
        id={key}
        type="number"
        min={key === "cleanup_hour" ? 0 : MIN_LOG_DAYS}
        value={value(key)}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      />
    </div>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>{translate("host:m_73ee420285b4")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground text-xs">{translate("host:m_abaac82b724a")}</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {field("query_log_days", translate("host:m_7cb06d91aa19"))}
          {field("cube_log_days", translate("host:m_1323c007fbe8"))}
          {field("perf_record_days", translate("host:m_192c2c5eb4ef"))}
          {field("mcp_log_days", translate("host:m_f4dd1c352946"))}
          {field("cleanup_hour", translate("host:m_2e70c8e8ee8e"))}
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={submit} disabled={save.isPending}>
            <Save /> {translate("host:m_a3030bf8f16d")}{" "}
          </Button>
          <span className="text-muted-foreground text-xs">
            {" "}
            {translate("host:m_599df7b0c4f5")}
            {formatInstant(q.data.last_cleanup_at)}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
