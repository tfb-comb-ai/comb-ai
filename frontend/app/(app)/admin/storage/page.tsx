"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useState } from "react";
import { Check, HardDrive, Minus } from "lucide-react";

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
import { formatBytes, formatCount, formatVersionId } from "@/lib/format";
import { useStorage } from "@/lib/hooks";
import { VersionPanel } from "@/components/storage/version-panel";
import { CodeKeyCard } from "@/components/code/code-key-card";
import { PersonalQuotaCard } from "@/components/storage/personal-quota-card";
import { cn } from "@/lib/utils";








export default function StoragePage() {
  const { locale: uiLocale } = useLocale();

  const storage = useStorage();
  const data = storage.data;
  const [picked, setPicked] = useState<string | null>(null);
  const datasets = data?.datasets ?? [];
  const backends = data?.backends ?? [];


  useEffect(() => {
    if (picked === null && datasets.length > 0) setPicked(datasets[0].id);
  }, [datasets, picked]);
  const selected = datasets.find((d) => d.id === picked) ?? null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={translate("host:m_fb587283ec59")}
        description={translate("host:m_5a623e5abbb8")}
      />

      {storage.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : !data ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HardDrive />
            </EmptyMedia>
            <EmptyTitle>{translate("host:m_09a8e0157aee")}</EmptyTitle>
            <EmptyDescription>{(storage.error as Error)?.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Card>
            <CardContent className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
              <Stat label={translate("host:m_08398ae566b7")} value={data.backend_label} />
              <Stat label={translate("host:m_20a8c471559a")} value={data.engine} figure />
              <Stat
                label={translate("host:m_187288e87023")}
                value={translate("host:m_60b5ae491d5a", { v0: data.dataset_count })}
              />
              <Stat
                label={translate("host:m_0e05470a0196")}
                value={translate("host:m_60b5ae491d5a", { v0: data.version_count })}
              />
              <Stat
                label={translate("host:m_c0aa76aebce6")}
                value={formatBytes(data.bytes_total)}
              />
              <Stat
                label={translate("host:m_95ad5bf35f52")}
                value={data.data_root}
                figure
                className="col-span-3"
              />
            </CardContent>
          </Card>

          <Card className="gap-0 py-0">
            <CardContent className="p-0">
              <ScrollArea>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{translate("host:m_187288e87023")}</TableHead>
                      <TableHead>{translate("host:m_c20ce4ac8848")}</TableHead>
                      <TableHead>{translate("host:m_837bc9576721")}</TableHead>
                      <TableHead className="text-right">
                        {translate("host:m_b64884b06989")}
                      </TableHead>
                      <TableHead className="text-right">
                        {translate("host:m_d8bc18f4c930")}
                      </TableHead>
                      <TableHead className="text-right">
                        {translate("host:m_c0aa76aebce6")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {datasets.map((d) => (
                      <TableRow
                        key={d.id}
                        onClick={() => setPicked(d.id)}
                        className={cn(
                          "cursor-pointer",
                          d.id === picked && "bg-sidebar-accent hover:bg-sidebar-accent",
                        )}
                      >
                        <TableCell>
                          <span className="font-medium">
                            {localizedRecordField(d, "name", uiLocale)}
                          </span>
                          <span className="figure text-muted-foreground ml-2 text-xs">{d.id}</span>
                        </TableCell>
                        <TableCell className="figure text-xs">{d.table}</TableCell>
                        <TableCell className="figure text-xs">
                          {d.current_version ? (
                            formatVersionId(d.current_version)
                          ) : (
                            <span className="text-muted-foreground">
                              {translate("host:m_fce750201dab")}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="figure text-right">{formatCount(d.rows)}</TableCell>
                        <TableCell className="figure text-right">{d.version_count}</TableCell>
                        <TableCell className="figure text-right">
                          {formatBytes(d.bytes_total)}
                        </TableCell>
                      </TableRow>
                    ))}
                    {datasets.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-muted-foreground py-6 text-center">
                          {" "}
                          {translate("host:m_94d2bd9960e0")}{" "}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </TableBody>
                </Table>
                <ScrollBar orientation="horizontal" />
              </ScrollArea>
            </CardContent>
          </Card>

          {selected ? <VersionPanel datasetId={selected.id} datasetName={selected.name} /> : null}

          <section className="space-y-2">
            <h2 className="text-muted-foreground text-xs font-medium">
              {translate("host:m_0f0ca2ca01fd")}
            </h2>


            {backends.map((b) => (
              <Card key={b.kind} className={cn("py-3", !b.enabled && "opacity-70")}>
                <CardContent className="flex gap-3 px-4">
                  <div className="pt-0.5">
                    {b.enabled ? (
                      <Check className="text-primary size-4" />
                    ) : (
                      <Minus className="text-muted-foreground size-4" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">
                        {localizedRecordField(b, "label", uiLocale)}
                      </span>
                      <Badge
                        variant={b.enabled ? "default" : "secondary"}
                        className="h-4 rounded-sm px-1.5 text-[10px]"
                      >
                        {b.enabled
                          ? translate("host:m_fa48e8938940")
                          : translate("host:m_af33de3507b4")}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground text-xs leading-relaxed">{b.note}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </section>
        </>
      )}
      <PersonalQuotaCard />
      <CodeKeyCard />
    </div>
  );
}

function Stat({
  label,
  value,
  figure,
  className,
}: {
  label: string;
  value: string;
  figure?: boolean;
  className?: string;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className={className}>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className={cn("truncate text-sm", figure && "figure")}>{value}</p>
    </div>
  );
}
