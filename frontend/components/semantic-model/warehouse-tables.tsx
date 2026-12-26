"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileCode2, Warehouse } from "lucide-react";

import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { SpaceConnectionSummary } from "@/lib/contracts.gen";
import type { WarehouseSource } from "@/lib/semantic-model";
import { spaceQueryKey } from "@/lib/space-selection";
import { useSpaceIdentity } from "@/lib/space-hooks";
import { useSpace } from "@/components/space-provider";
import { Group } from "@/components/datasets/sql-source-tree";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/model-editor-text";

import { WarehouseSqlDialog } from "./warehouse-sql-dialog";


export function useDirectConnections(spaceId: string | null | undefined) {
  const { tenant, actor } = useSpaceIdentity();
  const { spaces } = useSpace();


  const canUse = Boolean(
    spaces.find((space) => space.id === spaceId)?.permissions.includes("connections.use"),
  );
  const references = useQuery({
    queryKey: spaceQueryKey(tenant, actor, spaceId ?? undefined, "connections"),
    enabled: Boolean(spaceId) && !!actor && tenant === "default" && canUse,
    queryFn: ({ signal }) =>
      api.get<SpaceConnectionSummary[]>(
        `/spaces/${encodeURIComponent(spaceId ?? "")}/connections`,
        signal,
      ),
    staleTime: 0,
    gcTime: 0,
  });
  return { canUse, references, direct: (references.data ?? []).filter((r) => r.direct_query) };
}








export function WarehouseTables({
  spaceId,
  disabled,
  taken,
  onAdd,
}: {
  spaceId: string | null | undefined;
  disabled: boolean;

  taken: ReadonlySet<string>;
  onAdd: (source: WarehouseSource) => void;
}) {
  const { canUse, references, direct } = useDirectConnections(spaceId);
  const [writing, setWriting] = useState<SpaceConnectionSummary | null>(null);

  if (!spaceId || !canUse) return null;
  return (
    <>
      <Group icon={Warehouse} title={translate("host:m_1c5354da9bf0")} hint={t.directHint()}>
        {references.isLoading ? (
          <Skeleton className="h-6 w-full" />
        ) : references.error ? (
          <Alert variant="destructive">
            <AlertDescription className="text-xs">{references.error.message}</AlertDescription>
          </Alert>
        ) : direct.length === 0 ? (
          <p className="text-muted-foreground px-1.5 py-1 text-xs">{t.noDirect()}</p>
        ) : (
          direct.map((reference) => (
            <div
              key={reference.id}
              className="hover:bg-accent/50 flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-xs"
            >
              <Warehouse className="text-muted-foreground size-3 shrink-0" />
              <span className="min-w-0 truncate" title={reference.name}>
                {reference.name}
              </span>
              <Button
                className="ml-auto"
                variant="ghost"
                size="icon-xs"
                title={t.addSqlTable()}
                aria-label={t.addSqlTableFrom(reference.name)}
                disabled={disabled}
                onClick={() => setWriting(reference)}
              >
                <FileCode2 />
              </Button>
            </div>
          ))
        )}
      </Group>
      {writing && spaceId ? (
        <WarehouseSqlDialog
          spaceId={spaceId}
          connection={writing}
          taken={taken}
          onClose={() => setWriting(null)}
          onDone={(table) => {
            onAdd({
              registration_id: writing.id,
              schema_name: "",
              sql: table.sql,
              name: table.name,
              columns: table.columns,
              primary_key: table.primary_key,
            });
            setWriting(null);
          }}
        />
      ) : null}
    </>
  );
}
