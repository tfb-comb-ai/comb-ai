"use client";

import { UserRef } from "@/components/user-ref";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { localizedRecordField } from "@/i18n/record-text";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CollectionSnapshotRecord, DatasetTableEntry } from "@/lib/contracts.gen";
import { SNAPSHOT_STATUS, SNAPSHOT_TRIGGER, tableOriginText } from "@/lib/dataset-collection-form";
import { formatInstant } from "@/lib/format";


export function VersionsDialog({
  open,
  onOpenChange,
  snapshots,
  tables,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  snapshots: CollectionSnapshotRecord[];
  tables: DatasetTableEntry[];
}) {
  const { locale } = useLocale();
  const names = Object.fromEntries(
    tables.map((t) => [t.id, localizedRecordField(t, "name", locale)]),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{translate("host:m_7c1de15ed093")}</DialogTitle>
          <DialogDescription>
            {translate("common:codeRepo.datasetEditor.versionsHint")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {snapshots.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {translate("common:codeRepo.datasetEditor.noVersions")}
            </p>
          ) : null}
          {snapshots.map((s) => (
            <SnapshotRow key={s.id} snapshot={s} names={names} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SnapshotRow({
  snapshot: s,
  names,
}: {
  snapshot: CollectionSnapshotRecord;
  names: Record<string, string>;
}) {
  const [open, setOpen] = useState(!!s.current);
  const ok = Object.entries(s.tables ?? {});
  const failed = Object.entries(s.failed_tables ?? {});
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-md border">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="group h-auto w-full justify-start gap-2 p-2 text-left">
          <ChevronRight className="transition-transform group-data-[state=open]:rotate-90" />
          <span className="font-medium">{translate("host:m_1d4480d0d591", { v0: s.number })}</span>
          {s.current ? <Badge>{translate("host:m_cb62ebd689ee")}</Badge> : null}
          <Badge
            variant={
              s.status === "ready"
                ? "outline"
                : s.status === "failed" || s.status === "cancelled"
                  ? "destructive"
                  : "secondary"
            }
          >
            {SNAPSHOT_STATUS[s.status]}
          </Badge>
          <span className="text-muted-foreground text-xs">
            r{s.definition_revision} · {SNAPSHOT_TRIGGER[s.trigger]} ·{" "}
            <UserRef id={s.created_by} plain /> · {formatInstant(s.finished_at ?? s.created_at)}
          </span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t p-2 text-xs">
        {ok.map(([id, t]) => (
          <div key={id} className="flex items-center gap-2 py-0.5">
            <span className="min-w-32">{names[id] ?? id}</span>
            <span className="text-muted-foreground">
              {translate("host:m_df4fb2cfbf79", { v0: (t.rows ?? 0).toLocaleString() })}
            </span>
            <span className="text-muted-foreground">{tableOriginText(t)}</span>
            <Link
              className="ml-auto underline"
              href={`/admin/datasets/edit?id=${encodeURIComponent(t.asset_id)}&version=${encodeURIComponent(t.version_id)}`}
            >
              {translate("host:m_57db08d36305")}
            </Link>
          </div>
        ))}
        {failed.map(([id, reason]) => (
          <div key={id} className="text-destructive py-0.5">
            {translate("host:m_ba72ae65445d", { v0: names[id] ?? id, v1: reason })}
          </div>
        ))}

        {s.status !== "ready" && failed.length === 0 && s.error ? (
          <div className="text-destructive py-0.5">{s.error}</div>
        ) : null}
        {s.status === "ready" && ok.length === 0 ? (
          <p className="text-muted-foreground">{translate("host:m_6acd9860edc7")}</p>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
