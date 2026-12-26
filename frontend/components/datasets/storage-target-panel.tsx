"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatInstant } from "@/lib/format";
import type { AssetStorageOverview } from "@/lib/contracts.gen";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";





export function StorageTargetPanel({
  datasetId,
  onShowReferences,
}: {
  datasetId: string;
  onShowReferences: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const overview = useQuery({
    queryKey: ["dataset-assets", "storage", datasetId],
    queryFn: () =>
      api.get<AssetStorageOverview>(`/dataset-assets/${encodeURIComponent(datasetId)}/storage`),
  });
  const data = overview.data;
  const current = data?.versions.find((item) => item.is_current);
  if (overview.isPending) return <Skeleton className="h-64" />;
  if (overview.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {" "}
          {translate("host:m_cada0e9f64d6")}
          {overview.error.message}
          <Button variant="outline" size="sm" onClick={() => void overview.refetch()}>
            {" "}
            {translate("host:m_b8784c8dd563")}{" "}
          </Button>
        </AlertDescription>
      </Alert>
    );
  if (!data) return null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={overview.isFetching}
          onClick={() => void overview.refetch()}
        >
          {" "}
          {translate("host:m_802a407c7743")}{" "}
        </Button>
        <Button variant="outline" onClick={onShowReferences}>
          {" "}
          {translate("host:m_9541f8f3e900")}{" "}
        </Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{translate("host:m_6e89737a00e1")}</CardTitle>
          <CardDescription>
            {current
              ? translate("host:m_2d51d6244760", {
                  v0: current.version_id,
                  v1: formatInstant(current.created_at),
                })
              : translate("host:m_64a6c73f5f0f")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.sources.length ? (
            data.sources.map((source, index) => (
              <div key={index}>
                <p className="font-medium">{localizedRecordField(source, "name", uiLocale)}</p>
                <p className="text-muted-foreground text-sm">{source.detail}</p>
              </div>
            ))
          ) : (
            <p className="text-muted-foreground text-sm"> {translate("host:m_0decab343c6a")} </p>
          )}
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">{translate("host:m_303acae4daf1")}</p>
            {data.updates.length ? (
              data.updates.map((entry) => (
                <div key={`${entry.kind}:${entry.resource_id}`} className="flex flex-col gap-1">
                  <Link
                    className="text-primary text-sm underline underline-offset-4"
                    href={`${entry.kind === "collection" ? "/admin/collections/edit" : "/workflows/edit"}?id=${encodeURIComponent(entry.resource_id)}`}
                  >
                    {entry.kind === "collection"
                      ? translate("host:m_0ba5cfc049bf")
                      : translate("host:m_716802e22516")}
                    ：{localizedRecordField(entry, "name", uiLocale)}
                  </Link>
                  <p className="text-muted-foreground text-sm">{entry.detail}</p>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground text-sm"> {translate("host:m_ec9a5f559640")} </p>
            )}
            <p className="text-muted-foreground text-sm"> {translate("host:m_92da5c8ed0db")} </p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{translate("host:m_ce2ef10e365e")}</CardTitle>
          <CardDescription> {translate("host:m_9b02290b1086")} </CardDescription>
        </CardHeader>
        <CardContent>
          {!data.versions.length ? (
            <p className="text-muted-foreground text-sm">{translate("host:m_ad66c6837d02")}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{translate("host:m_0b7e2876922e")}</TableHead>
                  <TableHead>{translate("host:m_8f5b52c80e62")}</TableHead>
                  <TableHead>{translate("host:m_7c1de15ed093")}</TableHead>
                  <TableHead>{translate("host:m_631e70296725")}</TableHead>
                  <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.versions.flatMap((item) => [
                  <TableRow key={`file:${item.version_id}`}>
                    <TableCell>{translate("host:m_f6b9dc8bcf7b")}</TableCell>
                    <TableCell>{translate("host:m_2fa3e3d726f5")}</TableCell>
                    <TableCell>
                      {item.version_id}
                      {item.is_current ? translate("host:m_58d8cd20d2e6") : ""}
                    </TableCell>
                    <TableCell>{formatInstant(item.created_at)}</TableCell>
                    <TableCell>
                      {" "}
                      {translate("host:m_1bd91a7d0c53")}
                      {item.row_count != null
                        ? translate("host:m_42bf6dad04f1", { v0: item.row_count })
                        : ""}
                    </TableCell>
                  </TableRow>,
                  item.query_copy_at ? (
                    <TableRow key={`query:${item.version_id}`}>
                      <TableCell>{translate("host:m_a88c67b308a6")}</TableCell>
                      <TableCell>{translate("host:m_f3475c424360")}</TableCell>
                      <TableCell>{item.version_id}</TableCell>
                      <TableCell>{formatInstant(item.query_copy_at)}</TableCell>
                      <TableCell>{translate("host:m_3a2194da3bdd")}</TableCell>
                    </TableRow>
                  ) : null,
                ])}
              </TableBody>
            </Table>
          )}
          {current && !current.query_copy_at && (
            <p className="text-muted-foreground mt-3 text-sm">
              {" "}
              {translate("host:m_3cb9a0120c6a")}{" "}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
