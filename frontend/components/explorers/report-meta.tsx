"use client";

import { UserRef } from "@/components/user-ref";
import Link from "next/link";
import { translate } from "@/i18n/runtime";
import { NotApplicable } from "@/components/data-factory/metadata";
import type { LibraryItem } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { reportKindLabel } from "@/components/explorers/report-kind";
import { cn } from "@/lib/utils";


const TONES = {
  published:
    "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-400",
  pending:
    "border-amber-600/20 bg-amber-500/10 text-amber-700 dark:border-amber-400/20 dark:text-amber-400",
  draft: "border-transparent bg-muted text-muted-foreground",
};

export function ReportStatus({ item }: { item: LibraryItem }) {
  if (item.kind === "folder") return null;
  if (item.source_file_id)
    return <Badge variant="outline">{translate("host:m_5538eb3fa24d")}</Badge>;
  if (!item.published_version)
    return (
      <Badge variant="outline" className={cn("text-xs", TONES.draft)}>
        {translate("host:m_2a2fd29bd27a")}
      </Badge>
    );

  const pending = item.latest_version > item.published_version;
  const published = translate("host:m_5eaaac5faa13", { v0: item.published_version });
  return (
    <Badge
      variant="outline"
      className={cn("text-xs", pending ? TONES.pending : TONES.published)}
      title={pending ? published : undefined}
    >
      {pending ? translate("host:m_41df60ffba73") : published}
    </Badge>
  );
}


export function ReportSharing({ item }: { item: LibraryItem }) {
  if (item.share_count == null) return null;
  return (
    <p className="text-muted-foreground mt-1 text-xs">
      {item.share_count
        ? translate("common:reportSharedTo", { count: item.share_count })
        : translate("common:reportNotShared")}
    </p>
  );
}


export function ReportReferences({ item, route }: { item: LibraryItem; route: string }) {
  const applicable = (item.kind === "chart" || item.kind === "dashboard") && !item.source_file_id;
  if (!applicable) return <NotApplicable />;
  const rows = item.references ?? [];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs"
          aria-label={translate("host:m_05d163b91b41", { v0: rows.length })}
        >
          {rows.length
            ? translate("host:m_72395b5697bc", { v0: rows.length })
            : translate("host:m_baef83bdad35")}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)]" align="end">
        <p className="text-sm font-medium">{translate("common:reportReferences")}</p>
        <p className="text-muted-foreground mt-1 text-xs">
          {translate("common:reportReferencesHint")}
        </p>
        {rows.length > 0 && (
          <ul className="mt-3 flex max-h-72 flex-col gap-2 overflow-auto text-xs">
            {rows.map((row) => (
              <li key={`${row.kind}:${row.id}`}>
                <Link
                  className="text-primary underline underline-offset-4"
                  href={`${route}?file=${encodeURIComponent(row.id)}`}
                >
                  {reportKindLabel(row.kind)} · {row.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}


export function WhoWhen({
  id,
  name,
  at,
  space,
}: {
  id: string | null | undefined;
  name: string | null | undefined;
  at: string | null | undefined;

  space?: { id: string; permissions: readonly string[] };
}) {
  return (
    <>
      <div>
        {id ? (
          <UserRef id={id} name={name} space={space?.id} spacePerms={space?.permissions} />
        ) : (
          name || translate("host:m_7450cc5b16e2")
        )}
      </div>
      <div className="text-muted-foreground mt-1 tabular-nums">
        {at ? formatInstant(at) : translate("host:m_7450cc5b16e2")}
      </div>
    </>
  );
}
