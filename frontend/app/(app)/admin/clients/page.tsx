"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { LayoutList } from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatInstant, formatRelative } from "@/lib/format";
import { useApiClients } from "@/lib/hooks";

export default function ClientsPage() {
  const { locale: uiLocale } = useLocale();

  const { data, isLoading } = useApiClients();

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_5582c873ebfb")}
        description={translate("host:m_9b7d582d1ddd")}
      />

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : (data ?? []).length === 0 ? (
            <Empty className="border-0">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <LayoutList />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_0c0bcb3a9217")}</EmptyTitle>
                <EmptyDescription> {translate("host:m_2b25536777ec")} </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
                    <TableHead>Client ID</TableHead>
                    <TableHead>Scopes</TableHead>
                    <TableHead>{translate("host:m_dc4d662d071e")}</TableHead>
                    <TableHead>{translate("host:m_90c70831c051")}</TableHead>
                    <TableHead>{translate("host:m_6320b4a8722a")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data ?? []).map((client) => (
                    <TableRow key={client.id}>
                      <TableCell className="font-medium">
                        {localizedRecordField(client, "name", uiLocale)}
                      </TableCell>
                      <TableCell className="figure text-xs">{client.client_id}</TableCell>
                      <TableCell className="figure text-xs">{client.scopes || "—"}</TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatInstant(client.created_at)}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatRelative(client.last_used_at)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={client.enabled ? "secondary" : "outline"}
                          className="rounded-sm font-normal"
                        >
                          {client.enabled
                            ? translate("host:m_dfb802238b38")
                            : translate("host:m_a8c3698b5b8c")}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
