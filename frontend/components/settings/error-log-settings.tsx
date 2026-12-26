"use client";






import { UserRef } from "@/components/user-ref";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { Fragment, useState } from "react";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { ErrorLogEntry as AssistantErrorLogEntry } from "@/lib/assistant.gen";
import type { ErrorLogEntry } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";

const SOURCES = ["api", "scheduler", "cube", "assistant", "frontend"] as const;

const RANGES = [
  ["1", "host:m_03b4c3a9f038"],
  ["24", "host:m_ab2c18802e55"],
  ["168", "host:m_2b39b90c0558"],
  ["all", "host:m_12edbc42122f"],
] as const;

const REQUEST_ID = /^[A-Za-z0-9-]{8,36}$/;


const fromAssistant = (row: AssistantErrorLogEntry): ErrorLogEntry => ({
  ...row,

  last_seen_at: row.occurred_at,
  count: 1,
  source: "assistant",
  host: "",
  method: "",
  path: "",
  detail: {},
});

export function ErrorLogSettings() {
  useLocale();
  const params = useSearchParams();
  const [text, setText] = useState(params.get("rid") ?? "");
  const [term, setTerm] = useState(params.get("rid") ?? "");
  const [source, setSource] = useState("all");

  const [range, setRange] = useState<string>(params.get("rid") ? "all" : "24");
  const [open, setOpen] = useState<string | null>(null);

  const query = new URLSearchParams();
  if (term) query.set(REQUEST_ID.test(term) ? "request_id" : "q", term);
  const platformQuery = new URLSearchParams(query);
  if (source !== "all" && source !== "assistant") platformQuery.set("source", source);
  const since =
    range === "all" ? null : new Date(Date.now() - Number(range) * 3600_000).toISOString();
  if (since) platformQuery.set("since", since);
  const logs = useQuery({
    queryKey: ["error-logs", term, source, range],
    queryFn: async ({ signal }) => {


      const [platform, assistant] = await Promise.all([
        source === "assistant"
          ? Promise.resolve([] as ErrorLogEntry[])
          : api.get<ErrorLogEntry[]>(`/admin/error-logs?${platformQuery}`, signal),
        source === "all" || source === "assistant"
          ? api
              .get<AssistantErrorLogEntry[]>(`/assistant/admin/error-logs?${query}`, signal)
              .catch(() => [] as AssistantErrorLogEntry[])
          : Promise.resolve([] as AssistantErrorLogEntry[]),
      ]);
      return [
        ...platform,

        ...assistant.map(fromAssistant).filter((row) => !since || row.occurred_at >= since),
      ].sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at));
    },
    staleTime: 0,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_78c12bd2a881")}
        description={translate("host:m_d82b6c3e2bbe")}
      />
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setOpen(null);
          setTerm(text.trim());
        }}
      >
        <Input
          className="max-w-96 font-mono text-xs"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={translate("host:m_5f7768fe440b")}
        />
        <Select value={source} onValueChange={setSource}>
          <SelectTrigger className="w-36" aria-label={translate("host:m_a488e93d69cc")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{translate("host:m_9f357adb6100")}</SelectItem>
            {SOURCES.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={range} onValueChange={setRange}>
          <SelectTrigger className="w-36" aria-label={translate("host:m_07eb730af899")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {translate(label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" variant="outline">
          {translate("host:m_bcd6771e08ec")}
        </Button>
      </form>

      {logs.error ? (
        <p className="text-destructive text-sm">
          {logs.error instanceof Error ? logs.error.message : String(logs.error)}
        </p>
      ) : logs.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : !logs.data?.length ? (
        <p className="text-muted-foreground text-sm">
          {term ? translate("host:m_c6a33d93f9bd") : translate("host:m_d2468b50f411")}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-44">{translate("host:m_460eb446276c")}</TableHead>
              <TableHead className="w-24">{translate("host:m_a488e93d69cc")}</TableHead>
              <TableHead>{translate("host:m_c560201b331c")}</TableHead>
              <TableHead className="w-16 text-right">{translate("host:m_05c518eb94a0")}</TableHead>
              <TableHead>{translate("host:m_77e1ea5c5688")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.data.map((row) => (
              <Fragment key={row.id}>
                <TableRow
                  className="cursor-pointer"
                  onClick={() => setOpen(open === row.id ? null : row.id)}
                  data-testid="error-log-row"
                >
                  <TableCell className="figure text-xs">
                    {formatInstant(row.last_seen_at)}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        row.level === "error" || row.level === "critical"
                          ? "destructive"
                          : "outline"
                      }
                      className="rounded-sm text-[10px]"
                    >
                      {row.source}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-96">
                    <div className="truncate font-mono text-xs">{row.event}</div>
                    {row.message ? (
                      <div className="text-muted-foreground truncate text-xs">{row.message}</div>
                    ) : null}
                  </TableCell>
                  <TableCell className="figure text-right text-xs" data-testid="error-log-count">
                    {(row.count ?? 1) > 1 ? `×${row.count}` : ""}
                  </TableCell>
                  <TableCell className="max-w-64 truncate font-mono text-xs">
                    {[row.method, row.path].filter(Boolean).join(" ")}
                  </TableCell>
                </TableRow>
                {open === row.id ? (
                  <TableRow>
                    <TableCell colSpan={5} className="bg-muted/40">
                      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-xs">
                        <dt className="text-muted-foreground">request_id</dt>
                        <dd className="font-mono">
                          {row.request_id ? (

                            <button
                              type="button"
                              className="underline-offset-2 hover:underline"
                              onClick={() => {
                                setText(row.request_id ?? "");
                                setTerm(row.request_id ?? "");
                                setRange("all");
                                setOpen(null);
                              }}
                            >
                              {row.request_id}
                            </button>
                          ) : (
                            "—"
                          )}
                        </dd>
                        <dt className="text-muted-foreground">
                          {translate("host:m_9f3c49eb8b23")}
                        </dt>
                        <dd className="figure">
                          {formatInstant(row.occurred_at)}
                          {(row.count ?? 1) > 1
                            ? ` → ${formatInstant(row.last_seen_at)} · ×${row.count}`
                            : ""}
                        </dd>
                        <dt className="text-muted-foreground">
                          {translate("host:m_30c1ed720630")}
                        </dt>
                        <dd className="font-mono">
                          {row.source} · {row.host || "—"}
                        </dd>
                        <dt className="text-muted-foreground">
                          {translate("host:m_3d9d02e83d39")}
                        </dt>
                        <dd>{row.level}</dd>
                        {typeof row.detail?.actor === "string" && row.detail.actor ? (
                          <>
                            <dt className="text-muted-foreground">
                              {translate("host:m_6376f5e491a5")}
                            </dt>
                            <dd>
                              <UserRef id={row.detail.actor} />
                            </dd>
                          </>
                        ) : null}
                        {row.logger ? (
                          <>
                            <dt className="text-muted-foreground">logger</dt>
                            <dd className="font-mono">{row.logger}</dd>
                          </>
                        ) : null}
                        {row.message ? (
                          <>
                            <dt className="text-muted-foreground">
                              {translate("host:m_1d8f4505ff49")}
                            </dt>
                            <dd className="font-mono break-all whitespace-pre-wrap">
                              {row.message}
                            </dd>
                          </>
                        ) : null}
                      </dl>
                      {row.traceback ? (
                        <pre className="bg-background mt-2 max-h-96 overflow-auto rounded p-2 text-[11px]">
                          {row.traceback}
                        </pre>
                      ) : null}
                      {Object.keys(row.detail ?? {}).length ? (
                        <pre className="bg-background mt-2 max-h-64 overflow-auto rounded p-2 text-[11px]">
                          {JSON.stringify(row.detail, null, 2)}
                        </pre>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
