"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy } from "@/components/icons/animated";
import { toast } from "sonner";

import { Snippet } from "@/components/model-access/model-access";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { NativeQueryRequest } from "@/lib/contracts.gen";
import { jsonApiSnippets, pgEndpoint, psqlSnippet } from "@/lib/model-access";
import { t } from "@/lib/model-editor-text";
import { publicRequest, toPgSql } from "@/lib/query-api";
import { cn } from "@/lib/utils";


const SqlEditor = dynamic(() => import("@/components/sql/editor"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});


export type GeneratedSql = { sql: string; params?: unknown[] } | { error: string };

type Tab = "lineage" | "sql" | "rest" | "pg" | "graphql";






export function QueryApiTabs({
  request,
  lineage,
  sql,
  preview,
  className,
}: {
  request: NativeQueryRequest | null;
  lineage: ReactNode;
  sql: GeneratedSql | undefined;
  preview: boolean;
  className?: string;
}) {
  const [tab, setTab] = useState<Tab>("lineage");

  const [origin, setOrigin] = useState("https://<host>");
  const [host, setHost] = useState("<host>");
  useEffect(() => {
    setOrigin(window.location.origin);
    setHost(window.location.hostname);
  }, []);
  const sqlEndpoint = useQuery({
    queryKey: ["semantic-model-sql-endpoint"],
    queryFn: () => api.request<string>("/semantic-models/sql-endpoint"),
  });
  const pg = pgEndpoint(sqlEndpoint.data, host);
  const body = request ? publicRequest(request) : null;
  const pgSql = request ? toPgSql(request) : null;
  const notYet = (
    <p className="text-muted-foreground text-xs">{translate("host:m_55789212d7f4")}</p>
  );
  const previewNote = preview ? (
    <Alert>
      <AlertDescription>{translate("host:m_4021692edbbc")}</AlertDescription>
    </Alert>
  ) : null;
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => toast.success(t.sqlCopied()),
      () => toast.error(t.copyFailed()),
    );

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as Tab)}
      className={cn("flex min-h-0 flex-col gap-2", className)}
    >
      <TabsList className="max-w-full shrink-0 overflow-x-auto">
        <TabsTrigger value="lineage">{translate("host:m_0b03c9d36bee")}</TabsTrigger>
        <TabsTrigger value="sql">{translate("host:m_c3dff4cd2651")}</TabsTrigger>
        <TabsTrigger value="rest">REST API</TabsTrigger>
        <TabsTrigger value="pg">SQL API</TabsTrigger>
        <TabsTrigger value="graphql">GraphQL API</TabsTrigger>
      </TabsList>

      <TabsContent value="lineage" className="flex min-h-[28rem] flex-1 flex-col">
        {lineage}
      </TabsContent>

      <TabsContent value="sql" className="flex min-h-80 flex-1 flex-col rounded-md border">
        <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs">
          <strong>{translate("host:m_c3dff4cd2651")}</strong>
          {sql && "sql" in sql ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className="ml-auto"
              aria-label={t.copySql()}
              onClick={() => copy(sql.sql)}
            >
              <Copy />
            </Button>
          ) : null}
        </div>
        {sql && "sql" in sql ? (
          <>
            <div className="min-h-64 flex-1">
              <SqlEditor value={sql.sql} readOnly onChange={() => undefined} />
            </div>
            {sql.params?.length ? (
              <div className="border-t px-3 py-2 text-xs">
                <span className="text-muted-foreground">{translate("host:m_9634fb0832be")}</span>
                <ol className="mt-1 flex flex-col gap-0.5 font-mono">
                  {sql.params.map((value, i) => (
                    <li key={i} className="break-all">
                      ${i + 1} = {JSON.stringify(value)}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </>
        ) : (
          <p className={cn("p-3 text-xs", sql ? "text-destructive" : "text-muted-foreground")}>
            {sql && "error" in sql ? t.sqlFailed(sql.error) : t.sqlAfterRun()}
          </p>
        )}
      </TabsContent>

      <TabsContent value="rest" className="space-y-3">
        {previewNote}
        <p className="text-sm">{translate("host:m_3b03c1a3c169")}</p>
        {body
          ? (() => {
              const snippets = jsonApiSnippets(`${origin}/api/v1`, body);
              return (
                <>
                  <Snippet label="curl" code={snippets.curl} />
                  <Snippet label="Python" code={snippets.python} />
                  <Snippet label="JavaScript" code={snippets.javascript} />
                </>
              );
            })()
          : notYet}
      </TabsContent>

      <TabsContent value="pg" className="space-y-3">
        {previewNote}
        {request ? (
          <>
            <p className="text-sm">
              {translate("host:m_750741a33c6a", {
                v0: pg.pgHost,
                v1: pg.pgPort,
                v2: request.model_id,
              })}
            </p>
            {pgSql ? (
              <>
                <Snippet label="SQL" code={pgSql} />
                <Snippet
                  label="psql"
                  code={psqlSnippet({ ...pg, modelId: request.model_id }, pgSql)}
                />
              </>
            ) : (
              <p className="text-muted-foreground text-sm">{translate("host:m_e42cd9a70be9")}</p>
            )}
          </>
        ) : (
          notYet
        )}
      </TabsContent>

      <TabsContent value="graphql">
        <Alert>
          <AlertDescription>{translate("host:m_6b02552411ef")}</AlertDescription>
        </Alert>
      </TabsContent>
    </Tabs>
  );
}
