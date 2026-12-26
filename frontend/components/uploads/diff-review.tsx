"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { AlertTriangle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ChangedRow, UploadDiff } from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";

interface DiffReviewProps {

  diff: UploadDiff | null;
  loading: boolean;
  onBack: () => void;
  onConfirm: () => void;
  confirming: boolean;
}










export function DiffReview({ diff, loading, onBack, onConfirm, confirming }: DiffReviewProps) {
  const { locale: uiLocale } = useLocale();

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {loading || !diff ? (
        <div className="text-muted-foreground flex flex-1 items-center justify-center gap-2 text-sm">
          <Spinner /> {translate("host:m_8e20b729ded8")}{" "}
        </div>
      ) : (
        <>
          <Summary diff={diff} />
          <ScrollArea className="min-h-0 flex-1">
            <div className="space-y-4 pr-2">
              <Section
                title={translate("host:m_97fb183d5d2e")}
                count={diff.changed ?? 0}
                tone="changed"
              >
                <ChangedTable entries={diff.changed_rows ?? []} />
              </Section>
              <Section
                title={translate("host:m_0006d696d8e1")}
                count={diff.added ?? 0}
                tone="added"
              >
                <RowTable rows={diff.added_rows ?? []} tone="added" />
              </Section>
              <Section
                title={translate("host:m_2f9daa828907")}
                count={diff.removed ?? 0}
                tone="removed"
              >
                <RowTable rows={diff.removed_rows ?? []} tone="removed" />
              </Section>
            </div>
          </ScrollArea>
        </>
      )}
      <div className="flex shrink-0 items-center gap-2 border-t pt-3">
        <Button variant="outline" onClick={onBack} disabled={confirming}>
          {" "}
          {translate("host:m_da336fdc0dbd")}{" "}
        </Button>
        <Button onClick={onConfirm} disabled={confirming || loading || !diff}>
          {confirming ? <Spinner /> : null} {translate("host:m_9ebe36f8cf23")}{" "}
        </Button>
      </div>
    </div>
  );
}

function Summary({ diff }: { diff: UploadDiff }) {
  const { locale: uiLocale } = useLocale();

  const conflicting = diff.conflicting_keys ?? 0;
  const duplicate = diff.duplicate_keys ?? 0;
  return (
    <div className="shrink-0 space-y-1.5 text-xs">
      {(diff.added ?? 0) + (diff.changed ?? 0) + (diff.removed ?? 0) === 0 ? (
        <p className="text-muted-foreground">{translate("host:m_9205aeac1abc")}</p>
      ) : null}
      {diff.truncated ? (
        <p className="text-muted-foreground"> {translate("host:m_6ed1b5ad7078")} </p>
      ) : null}
      {duplicate > 0 ? (
        <p
          className={cn(
            "flex items-center gap-1.5",
            conflicting > 0 ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {conflicting > 0 ? <AlertTriangle className="size-3.5 shrink-0" /> : null}{" "}
          {translate("host:m_b3b325de65b7")} {duplicate} {translate("host:m_fa0a0530573f")}{" "}
          {conflicting > 0
            ? translate("host:m_38a56c7d65a8", { v0: conflicting })
            : translate("host:m_5e645a411d43")}
        </p>
      ) : null}
    </div>
  );
}

function Section({
  title,
  count,
  tone,
  children,
}: {
  title: string;
  count: number;
  tone: "added" | "changed" | "removed";
  children: React.ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  if (count === 0) return null;
  const toneClass =
    tone === "added"
      ? "text-green-600 dark:text-green-500"
      : tone === "removed"
        ? "text-destructive"
        : "text-muted-foreground";
  return (
    <div>
      <h3 className={cn("mb-1.5 flex items-center gap-1.5 text-xs font-medium", toneClass)}>
        {title}
        <Badge variant="secondary" className="figure h-4 rounded-sm px-1 text-[10px]">
          {count}
        </Badge>
      </h3>
      {children}
    </div>
  );
}


function unionKeys(rows: Record<string, unknown>[]): string[] {
  const keys = new Set<string>();
  for (const row of rows) for (const k of Object.keys(row)) keys.add(k);
  return [...keys];
}


function RowTable({ rows, tone }: { rows: Record<string, unknown>[]; tone: "added" | "removed" }) {
  const { locale: uiLocale } = useLocale();

  const columns = unionKeys(rows);
  if (columns.length === 0) return null;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {columns.map((col) => (
            <TableHead key={col} className="figure text-xs font-medium">
              {col}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, i) => (
          <TableRow
            key={i}
            className={cn(
              tone === "added" ? "bg-green-500/10 hover:bg-green-500/15" : "bg-muted/60 opacity-70",
            )}
          >
            {columns.map((col) => (
              <TableCell key={col} className="figure text-xs">
                {String(row[col] ?? "")}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}


function ChangedTable({ entries }: { entries: ChangedRow[] }) {
  const { locale: uiLocale } = useLocale();

  const columns = unionKeys(entries.map((e) => e.after ?? {}));
  if (columns.length === 0) return null;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {columns.map((col) => (
            <TableHead key={col} className="figure text-xs font-medium">
              {col}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry, i) => (
          <TableRow key={i}>
            {columns.map((col) => {
              const isChanged = (entry.changed_keys ?? []).includes(col);
              return (
                <TableCell
                  key={col}
                  className={cn("figure text-xs", isChanged && "bg-destructive/15 font-medium")}
                >
                  {isChanged ? (
                    <>
                      <span className="text-muted-foreground line-through">
                        {String(entry.before?.[col] ?? "")}
                      </span>
                      {" → "}
                      {String(entry.after?.[col] ?? "")}
                    </>
                  ) : (
                    String(entry.after?.[col] ?? "")
                  )}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
