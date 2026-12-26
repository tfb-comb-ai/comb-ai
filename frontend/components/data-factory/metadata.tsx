"use client";
import { useSpace } from "@/components/space-provider";
import { UserRef } from "@/components/user-ref";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import Link from "next/link";
import type { FactoryMetadata, FactoryReference, LibraryItem } from "@/lib/contracts.gen";
import { formatInstant } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { TableCell } from "@/components/ui/table";

const routes = {
  collection: "/admin/collections/edit?id=",
  model: "/models/edit?id=",
  workflow: "/workflows/edit?id=",
  report: "/reports?file=",
};
const labels = {
  get collection() {
    return translate("host:m_bc51fb4e2e35");
  },
  get model() {
    return translate("host:m_0dcd014156b8");
  },
  get workflow() {
    return translate("host:m_c71d0bca46eb");
  },
  get report() {
    return translate("host:m_902b4f14042a");
  },
};

function References({ rows }: { rows: FactoryReference[] }) {
  const { locale: uiLocale } = useLocale();

  const count = new Set(rows.map((row) => `${row.kind}:${row.id}`)).size;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs"
          aria-label={translate("host:m_05d163b91b41", { v0: count })}
        >
          {count
            ? translate("host:m_72395b5697bc", { v0: count })
            : translate("host:m_baef83bdad35")}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-2rem)]" align="end">
        <p className="text-sm font-medium">{translate("host:m_6bb161d3f605")}</p>
        <p className="text-muted-foreground mt-1 text-xs"> {translate("host:m_e60c2f30d314")} </p>
        <ul className="mt-3 flex max-h-72 flex-col gap-3 overflow-auto text-xs">
          {rows.map((row, index) => (
            <li key={`${row.kind}:${row.id}:${index}`} className="flex flex-col gap-1">
              <Link
                className="text-primary underline underline-offset-4"
                href={routes[row.kind] + encodeURIComponent(row.id)}
              >
                {labels[row.kind]} · {localizedRecordField(row, "name", uiLocale)}
              </Link>
              <span className="text-muted-foreground">
                {row.stage === "draft"
                  ? translate("host:m_2a2fd29bd27a")
                  : translate("host:m_2dad87b07368")}{" "}
                · {row.detail}
              </span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function MetadataCells({
  metadata,
  folder,
  pending,
}: {
  metadata?: FactoryMetadata;
  folder?: LibraryItem;
  pending?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  const { current } = useSpace();
  const card = { space: current?.id, spacePerms: current?.permissions };

  if (!folder && !metadata) {
    return Array.from({ length: 4 }, (_, index) => (
      <TableCell key={index} className="text-muted-foreground">
        {pending ? <Skeleton className="h-4 w-20" /> : translate("host:m_fd2a29370809")}
      </TableCell>
    ));
  }
  const value = folder ?? metadata!;
  return (
    <>
      <TableCell>
        <div>
          {value.created_by ? (
            <UserRef id={value.created_by} name={(metadata ?? folder)?.created_by_name} {...card} />
          ) : (
            translate("host:m_7450cc5b16e2")
          )}
        </div>
        <div className="text-muted-foreground mt-1 tabular-nums">
          {value.created_at ? formatInstant(value.created_at) : translate("host:m_7450cc5b16e2")}
        </div>
      </TableCell>
      <TableCell>
        <div>
          {value.updated_by ? (
            <UserRef id={value.updated_by} name={(metadata ?? folder)?.updated_by_name} {...card} />
          ) : (
            translate("host:m_7450cc5b16e2")
          )}
        </div>
        <div className="text-muted-foreground mt-1 tabular-nums">
          {formatInstant(value.updated_at)}
        </div>
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {folder || metadata?.kind === "model" ? (

          <NotApplicable />
        ) : metadata?.data_updated_at ? (
          formatInstant(metadata.data_updated_at)
        ) : (
          translate("host:m_37619e8a6c29")
        )}
      </TableCell>
      <TableCell>
        {folder ? <NotApplicable /> : <References rows={metadata!.references ?? []} />}
      </TableCell>
    </>
  );
}


export function NotApplicable() {
  const text = translate("host:m_2746d995801b");
  return (
    <span className="text-muted-foreground/60" title={text} aria-label={text}>
      —
    </span>
  );
}
