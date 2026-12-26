"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { DatasetCollectionReference } from "@/lib/contracts.gen";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RefreshCw } from "@/components/icons/animated";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function CollectionReferences({ datasetId }: { datasetId: string }) {
  const { locale: uiLocale } = useLocale();

  const references = useQuery({
    queryKey: ["dataset-assets", "collection-references", datasetId],
    queryFn: () =>
      api.get<DatasetCollectionReference[]>(
        `/dataset-assets/${encodeURIComponent(datasetId)}/collection-references`,
      ),
  });
  const rows = references.data ?? [];
  const count = new Set(rows.map((row) => row.collection_id)).size;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {translate("host:m_218e74351144")}
          {references.isSuccess ? translate("host:m_bfe3c2be93ef", { v0: count }) : ""}
        </CardTitle>
        <CardDescription>{translate("host:m_2dbf748d2102")}</CardDescription>
        <CardAction>
          <Button
            variant="ghost"
            size="sm"
            disabled={references.isFetching}
            onClick={() => void references.refetch()}
          >
            <RefreshCw className={references.isFetching ? "animate-spin" : undefined} />
            {translate("host:m_dbc2a692b731")}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {references.isPending ? (
          <Skeleton className="h-32" />
        ) : references.isError ? (
          <Alert variant="destructive">
            <AlertDescription>
              {translate("host:m_5d4c47c562e0")}
              {references.error.message}
            </AlertDescription>
          </Alert>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">{translate("host:m_96ec7bbaf59d")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{translate("host:m_bc51fb4e2e35")}</TableHead>
                <TableHead>{translate("host:m_c3554c9b1324")}</TableHead>
                <TableHead>{translate("host:m_03e6e8465ab3")}</TableHead>
                <TableHead>{translate("host:m_0bf193b55b52")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => {

                const prev = rows[index - 1];
                const sameCollection = prev?.collection_id === row.collection_id;
                const sameTable = sameCollection && prev?.table_id === row.table_id;
                const next = rows[index + 1];
                const groupContinues =
                  next?.collection_id === row.collection_id && next?.table_id === row.table_id;
                return (
                  <TableRow
                    key={`${row.collection_id}:${row.stage}:${row.revision}:${row.table_id}`}
                    className={groupContinues ? "border-b-0" : undefined}
                  >
                    <TableCell className="align-top">
                      {sameCollection ? null : (
                        <>
                          <Link
                            className="text-primary underline-offset-4 hover:underline"
                            href={`/admin/collections/edit?id=${encodeURIComponent(row.collection_id)}`}
                            title={translate("host:m_83e0c9671b3e")}
                          >
                            {row.collection_name}
                          </Link>
                          <div className="text-muted-foreground figure text-xs">
                            {row.collection_id}
                          </div>
                        </>
                      )}
                    </TableCell>
                    <TableCell className="align-top">
                      {sameTable ? null : (
                        <>
                          {row.table_name}
                          <div className="text-muted-foreground figure text-xs">{row.table_id}</div>
                        </>
                      )}
                    </TableCell>
                    <TableCell>
                      {row.reference_kind === "table_asset"
                        ? translate("host:m_502fa87bd17a")
                        : translate("host:m_820449e05b7f")}
                    </TableCell>
                    <TableCell>
                      {
                        {
                          draft: translate("host:m_2a2fd29bd27a"),
                          published: translate("host:m_2dad87b07368"),
                          historical: translate("host:m_7af1c3fac7e7"),
                        }[row.stage]
                      }
                      <span className="text-muted-foreground figure"> · r{row.revision}</span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
