"use client";







import { useQuery } from "@tanstack/react-query";
import { Copy, RefreshCw, Search, X } from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserPicker, type PickerPerson } from "@/components/user-picker";
import { UserRef } from "@/components/user-ref";
import { useLocale } from "@/i18n/provider";
import { ApiError, api } from "@/lib/api";
import type { LogLine, LogPage, LogStreamList } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { settingsHref } from "@/lib/settings-route";
import {
  DEFAULT_FORM,
  LEVELS,
  defaultStream,
  formatBytes,
  formatDuration,
  formatLogTime,
  groupStreams,
  hasFilters,
  lineDetail,
  resolveForm,
  sameForm,
  searchPath,
  toLocalInput,
  type FormError,
  type LevelFilter,
  type LogForm,
  type LogQuery,
  type RangePreset,
} from "@/lib/system-logs";
import { st } from "@/lib/system-logs-text";
import { USER_SEARCH_KEY, searchUsers } from "@/lib/user-hooks";
import { cn } from "@/lib/utils";

const RANGE_LABEL: Record<RangePreset, () => string> = {
  "15m": st.r15m,
  "1h": st.r1h,
  "24h": st.r24h,
  "7d": st.r7d,
  custom: st.rCustom,
};
const FORM_ERROR: Record<Exclude<FormError, "stream">, () => string> = {
  missing: st.errMissing,
  order: st.errOrder,
  too_long: st.errTooLong,
};
const COLUMNS = 8;

type Result = {
  query: LogQuery;
  form: LogForm;
  lines: LogLine[];
  page: Omit<LogPage, "lines">;
  ms: number;
};

function LevelBadge({ level }: { level?: string | null }) {
  if (!level) return null;
  const lv = level.toLowerCase();
  return (
    <Badge
      variant={
        lv === "error" || lv === "critical"
          ? "destructive"
          : lv === "info"
            ? "secondary"
            : "outline"
      }
      className={cn(
        "rounded-sm px-1.5 text-[10px] uppercase",
        lv === "warning" && "border-amber-500/60 text-amber-700 dark:text-amber-400",
      )}
    >
      {lv}
    </Badge>
  );
}

function copy(text: string) {
  void navigator.clipboard
    ?.writeText(text)
    .then(() => toast.success(st.copied()))
    .catch(() => undefined);
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-2">
      <div className="text-muted-foreground mb-1 flex items-center justify-between text-xs">
        <span>{label}</span>
        <Button type="button" variant="ghost" size="xs" onClick={() => copy(text)}>
          <Copy />
          {st.copy()}
        </Button>
      </div>
      <pre className="bg-background max-h-96 overflow-auto rounded p-2 font-mono text-[11px] whitespace-pre">
        {text}
      </pre>
    </div>
  );
}

export function SystemLogSettings() {
  useLocale();
  const streams = useQuery({
    queryKey: ["system-log-streams"],
    queryFn: ({ signal }) => api.get<LogStreamList>("/admin/system-logs/streams", signal),
    staleTime: 30_000,
  });
  const [form, setForm] = useState<LogForm>(DEFAULT_FORM);
  const [formError, setFormError] = useState<FormError | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const [known, setKnown] = useState<PickerPerson[]>([]);
  const inflight = useRef<AbortController | null>(null);

  const fetchPage = async (query: LogQuery, cursor: string | null) => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    setLoading(true);
    const started = performance.now();
    try {
      const page = await api.get<LogPage>(searchPath(query, cursor), controller.signal);
      return { page, ms: Math.round(performance.now() - started) };
    } finally {
      if (inflight.current === controller) {
        inflight.current = null;
        setLoading(false);
      }
    }
  };

  const failed = (e: unknown, keep: boolean) => {
    if (e instanceof DOMException && e.name === "AbortError") return;

    if (e instanceof ApiError && e.code === "LOG_SEARCH_BUSY") {
      toast.error(st.busy());
      return;
    }
    const message = e instanceof Error ? e.message : String(e);
    if (keep) toast.error(message);
    else setError(message);
  };


  const run = async (next: LogForm) => {
    const query = resolveForm(next);
    if ("error" in query) {
      setFormError(query.error === "stream" ? null : query.error);
      return;
    }
    setFormError(null);
    setError(null);
    try {
      const { page, ms } = await fetchPage(query, null);
      const { lines, ...meta } = page;
      setOpen(null);
      setResult({ query, form: next, lines, page: meta, ms });
    } catch (e) {

      failed(e, !!result);
    }
  };


  const more = async () => {
    if (!result?.page.next_cursor) return;
    try {
      const { page, ms } = await fetchPage(result.query, result.page.next_cursor);
      const { lines, ...meta } = page;
      const seen = new Set(result.lines.map((l) => l.id));
      setResult({
        ...result,
        lines: [...result.lines, ...lines.filter((l) => !seen.has(l.id))],
        page: meta,
        ms,
      });
    } catch (e) {

      if (e instanceof ApiError && e.code === "INVALID_CURSOR") return void run(result.form);
      failed(e, true);
    }
  };

  const update = (patch: Partial<LogForm>, now = false) => {
    const next = { ...form, ...patch };
    setForm(next);
    if (now) void run(next);
  };


  const list = streams.data;
  useEffect(() => {
    if (!list?.available || form.stream) return;
    const id = defaultStream(list.streams ?? []);
    if (id) update({ stream: id }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  const filterBy = (patch: Partial<LogForm>) => {
    setOpen(null);
    update(patch, true);
  };

  if (streams.isPending) return <Skeleton className="h-40 w-full" />;
  if (streams.error)
    return (
      <p className="text-destructive text-sm">
        {streams.error instanceof Error ? streams.error.message : String(streams.error)}
      </p>
    );

  const header = <PageHeader title={st.title()} description={st.description()} />;
  if (!list?.available || !list.streams?.length)
    return (
      <div className="space-y-4">
        {header}
        <div
          className="rounded-lg border border-dashed p-6 text-sm"
          data-testid="system-log-unavailable"
        >
          <p className="font-medium">
            {!list?.available
              ? list?.reason === "missing"
                ? st.missing()
                : st.notConfigured()
              : st.noStreams()}
          </p>
          {!list?.available ? (
            <p className="text-muted-foreground mt-1">{st.unavailableHint()}</p>
          ) : null}
        </div>
      </div>
    );

  const groups = groupStreams(list.streams);
  const current = list.streams.find((s) => s.id === form.stream);
  const dirty = !!result && !sameForm(form, result.form);
  const lines = result?.lines ?? [];

  return (
    <div className="space-y-4">
      {header}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(form);
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={form.stream}
            onValueChange={(stream) => {

              if (stream && stream !== form.stream) update({ stream }, true);
            }}
          >
            <SelectTrigger
              className="w-56"
              aria-label={st.stream()}
              data-testid="system-log-stream"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {groups.map((g) => (
                <SelectGroup key={g.service}>
                  <SelectLabel>{g.service}</SelectLabel>
                  {g.streams.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.id}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={form.preset}
            onValueChange={(value) => {
              const preset = value as RangePreset;
              if (!value || preset === form.preset) return;
              if (preset !== "custom") return update({ preset }, true);

              const resolved = resolveForm(form);
              const end = Date.now();
              const start = "error" in resolved ? end - 3600_000 : Date.parse(resolved.start);
              update({
                preset,
                customStart: form.customStart || toLocalInput(start),
                customEnd: form.customEnd || toLocalInput(end + 60_000),
              });
            }}
          >
            <SelectTrigger className="w-40" aria-label={st.range()} data-testid="system-log-range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(RANGE_LABEL) as RangePreset[]).map((p) => (
                <SelectItem key={p} value={p}>
                  {RANGE_LABEL[p]()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {form.preset === "custom" ? (
            <>
              <Input
                type="datetime-local"
                className="w-52"
                aria-label={st.start()}
                value={form.customStart}
                onChange={(e) => update({ customStart: e.target.value })}
              />
              <span className="text-muted-foreground">–</span>
              <Input
                type="datetime-local"
                className="w-52"
                aria-label={st.end()}
                value={form.customEnd}
                onChange={(e) => update({ customEnd: e.target.value })}
              />
            </>
          ) : null}
          <Select
            value={form.level || "all"}
            onValueChange={(v) => {
              const level = (v === "all" ? "" : v) as LevelFilter;
              if (v && level !== form.level) update({ level }, true);
            }}
          >
            <SelectTrigger className="w-40" aria-label={st.level()}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LEVELS.map((lv) => (
                <SelectItem key={lv || "all"} value={lv || "all"}>
                  {lv ? st.levelAtLeast(lv) : st.levelAll()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2" title={st.problemsHint()}>
            <Switch
              id="system-log-problems"
              checked={form.problems}
              onCheckedChange={(problems) => update({ problems }, true)}
              data-testid="system-log-problems"
            />
            <Label htmlFor="system-log-problems" className="text-sm font-normal">
              {st.problems()}
            </Label>
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Input
            className="w-48 font-mono text-xs"
            placeholder={st.event()}
            aria-label={st.event()}
            value={form.event}
            onChange={(e) => update({ event: e.target.value })}
          />
          <div className="flex w-56 items-center gap-1">
            <div className="min-w-0 flex-1">
              <UserPicker
                value={form.user}
                onChange={(user) => update({ user }, true)}
                search={searchUsers}
                searchKey={USER_SEARCH_KEY}
                known={known}
                placeholder={st.user()}
                aria-label={st.user()}
                className="min-h-8 py-0.5"
              />
            </div>
            {form.user ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={st.clearUser()}
                onClick={() => update({ user: "" }, true)}
              >
                <X />
              </Button>
            ) : null}
          </div>
          <Input
            className="w-64 font-mono text-xs"
            placeholder={st.requestId()}
            aria-label={st.requestId()}
            value={form.requestId}
            onChange={(e) => update({ requestId: e.target.value })}
            data-testid="system-log-request-id"
          />
          <Input
            className="w-48"
            placeholder={st.keyword()}
            aria-label={st.keyword()}
            value={form.q}
            onChange={(e) => update({ q: e.target.value })}
          />
          <Button type="submit" disabled={loading} data-testid="system-log-search">
            <Search />
            {st.search()}
          </Button>
          <Button type="button" variant="outline" disabled={loading} onClick={() => void run(form)}>
            <RefreshCw className={cn(loading && "animate-spin")} />
            {st.refresh()}
          </Button>
        </div>
        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {current ? (
            <span>
              {st.streamMeta(
                current.files,
                formatBytes(current.size_bytes),
                formatInstant(current.oldest_at),
              )}
            </span>
          ) : null}
          <span>{st.userHint()}</span>
          {dirty ? <span className="text-amber-700 dark:text-amber-400">{st.dirty()}</span> : null}
          {formError && formError !== "stream" ? (
            <span className="text-destructive">{FORM_ERROR[formError]()}</span>
          ) : null}
        </div>
      </form>

      {error ? <p className="text-destructive text-sm">{error}</p> : null}
      {!result ? (
        loading ? (
          <Skeleton className="h-40 w-full" />
        ) : null
      ) : (
        <div className={cn("space-y-2", loading && "opacity-60")}>
          {result.page.truncated ? (
            <div
              className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm"
              data-testid="system-log-truncated"
            >
              <span>{st.truncated(formatLogTime(result.page.scanned_until))}</span>
              {result.page.next_cursor ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loading}
                  onClick={() => void more()}
                >
                  {st.continueSearch()}
                </Button>
              ) : null}
            </div>
          ) : null}
          {!lines.length ? (
            <p
              className="text-muted-foreground py-6 text-center text-sm"
              data-testid="system-log-empty"
            >
              {hasFilters(result.query) ? st.emptyFiltered() : st.emptyRange()}
            </p>
          ) : (
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-44">{st.colTime()}</TableHead>
                  <TableHead className="w-20">{st.level()}</TableHead>
                  <TableHead className="w-48">{st.colEvent()}</TableHead>
                  <TableHead>{st.colRequest()}</TableHead>
                  <TableHead className="w-14 text-right">{st.colStatus()}</TableHead>
                  <TableHead className="w-20 text-right">{st.colDuration()}</TableHead>
                  <TableHead className="w-28">{st.colUser()}</TableHead>
                  <TableHead className="w-28">{st.requestId()}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line) => (
                  <Fragment key={line.id}>
                    <LogRow
                      line={line}
                      open={open === line.id}
                      onToggle={() => setOpen(open === line.id ? null : line.id)}
                      onRequest={(requestId) => filterBy({ requestId })}
                      onUser={(user, name) => {
                        setKnown((prev) => [
                          ...prev,
                          { user_id: user, display_name: name || user },
                        ]);
                        filterBy({ user });
                      }}
                    />
                    {open === line.id ? (
                      <TableRow>
                        <TableCell colSpan={COLUMNS} className="bg-muted/40 whitespace-normal">
                          <LineDetailView
                            line={line}
                            onRequest={(requestId) => filterBy({ requestId })}
                          />
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          )}
          <div
            className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs"
            data-testid="system-log-footer"
          >
            <span>
              {st.footer(
                lines.length,
                formatBytes(result.page.scanned_bytes ?? 0),
                formatDuration(result.ms),
              )}
            </span>
            {result.page.next_cursor && !result.page.truncated ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => void more()}
              >
                {st.loadMore()}
              </Button>
            ) : !result.page.next_cursor && lines.length ? (
              <span>{st.noMore()}</span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function LogRow({
  line,
  open,
  onToggle,
  onRequest,
  onUser,
}: {
  line: LogLine;
  open: boolean;
  onToggle: () => void;
  onRequest: (id: string) => void;
  onUser: (id: string, name: string) => void;
}) {
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  const time = <TableCell className="figure font-mono text-xs">{formatLogTime(line.ts)}</TableCell>;
  return (
    <TableRow
      className={cn("cursor-pointer align-top", open && "bg-muted/40")}
      onClick={onToggle}
      data-testid="system-log-row"
      data-request-id={line.request_id ?? ""}
      data-user-id={line.user_id ?? ""}
      data-level={line.level ?? ""}
      data-status={line.status ?? ""}
    >
      {line.kind === "text" ? (
        <>
          {time}
          <TableCell
            colSpan={COLUMNS - 1}
            className="font-mono text-xs break-all whitespace-pre-wrap"
          >
            {line.text}
          </TableCell>
        </>
      ) : (
        <>
          {time}
          <TableCell>
            <LevelBadge level={line.level} />
          </TableCell>
          <TableCell className="truncate font-mono text-xs" title={line.event ?? ""}>
            {line.event}
          </TableCell>
          <TableCell
            className="truncate font-mono text-xs"
            title={[line.method, line.path].filter(Boolean).join(" ")}
          >
            {line.method ? <span className="text-muted-foreground mr-1">{line.method}</span> : null}
            {line.path}
          </TableCell>
          <TableCell
            className={cn(
              "figure text-right font-mono text-xs",
              (line.status ?? 0) >= 500
                ? "text-destructive"
                : (line.status ?? 0) >= 400 && "text-amber-700 dark:text-amber-400",
            )}
          >
            {line.status ?? ""}
          </TableCell>
          <TableCell className="figure text-right text-xs">
            {formatDuration(line.duration_ms)}
          </TableCell>
          <TableCell className="truncate text-xs">
            {line.user_id ? (
              <button
                type="button"
                className="max-w-full truncate underline-offset-2 hover:underline"
                title={st.filterUser()}
                onClick={stop(() => onUser(line.user_id!, line.user ?? ""))}
                data-testid="system-log-user"
              >

                <UserRef id={line.user_id} name={line.user} plain />
              </button>
            ) : (
              (line.user ?? "")
            )}
          </TableCell>
          <TableCell className="truncate font-mono text-xs">
            {line.request_id ? (
              <button
                type="button"
                className="max-w-full truncate underline-offset-2 hover:underline"
                title={`${st.filterRequest()}：${line.request_id}`}
                onClick={stop(() => onRequest(line.request_id!))}
                data-testid="system-log-request"
              >
                {line.request_id}
              </button>
            ) : null}
          </TableCell>
        </>
      )}
    </TableRow>
  );
}

function LineDetailView({ line, onRequest }: { line: LogLine; onRequest: (id: string) => void }) {
  const detail = lineDetail(line);
  return (
    <div className="space-y-1 text-xs" data-testid="system-log-detail">
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {st.file()}：<span className="font-mono">{line.file}</span>
        </span>
        {line.request_id ? (
          <>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onRequest(line.request_id!)}
            >
              {st.filterRequest()}
            </Button>
            <Button type="button" size="xs" variant="outline" asChild>
              <Link
                href={settingsHref(
                  { scope: "platform", section: "error-logs" },
                  new URLSearchParams({ rid: line.request_id }),
                )}
              >
                {st.openErrorLog()}
              </Link>
            </Button>
          </>
        ) : null}
        {line.truncated ? (
          <span className="text-amber-700 dark:text-amber-400">{st.lineTruncated()}</span>
        ) : null}
      </div>
      {detail.fields.length ? (
        <dl className="grid grid-cols-[10rem_minmax(0,1fr)] gap-x-3 gap-y-1">
          {detail.fields.map(([key, value]) => (
            <Fragment key={key}>
              <dt className="text-muted-foreground truncate font-mono">{key}</dt>
              <dd className="font-mono break-all whitespace-pre-wrap">{value}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
      {detail.exception ? <CopyBlock label={st.stack()} text={detail.exception} /> : null}
      <CopyBlock label={st.raw()} text={detail.raw ?? line.text} />
    </div>
  );
}
