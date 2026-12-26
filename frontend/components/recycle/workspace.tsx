"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { RotateCcw, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { formatInstant } from "@/lib/format";
import type { LibraryItem, LibraryPage, RecycledItem } from "@/lib/contracts.gen";
import { useSpaces } from "@/lib/space-hooks";
import { useDeleteAsset } from "./provider";
import { FileDialog } from "@/components/explorers/report-library";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";



const REPO_REPORTS = new Set(["chart", "dashboard", "dataapp"]);
const managedByRepo = (item: { kind: string; report: LibraryItem | null }) =>
  item.report
    ? REPO_REPORTS.has(item.report.kind) && !item.report.source_file_id
    : item.kind === "collection";

const MotionRow = motion.create(TableRow);

const names: Record<string, string> = {
  get table() {
    return translate("host:m_187288e87023");
  },
  get collection() {
    return translate("host:m_bc51fb4e2e35");
  },
  get model() {
    return translate("host:m_0dcd014156b8");
  },
  get workflow() {
    return translate("host:m_c71d0bca46eb");
  },
  get connection() {
    return translate("host:m_8baecf5c1dac");
  },
  script: "脚本",
  get view() {
    return translate("host:m_1c5c06713870");
  },
  get metric() {
    return translate("host:m_b87e67c7dae0");
  },
  get capability() {
    return translate("host:m_8203a35a9485");
  },
  get variable() {
    return translate("host:m_a772fa4ebe36");
  },
  get variable_group() {
    return translate("host:m_0a5911eec651");
  },
  get version() {
    return translate("host:m_7c1de15ed093");
  },
  get folder() {
    return translate("host:m_7c7802d8adae");
  },
  get graphic() {
    return translate("host:m_902b4f14042a");
  },
  get perspective() {
    return translate("host:m_22d9e7c54b88");
  },
};

export function RecycleWorkspace({ spaceId, scope }: { spaceId?: string; scope?: "platform" }) {
  const { locale: uiLocale } = useLocale();

  const spaces = useSpaces();
  const client = useQueryClient();
  const remove = useDeleteAsset();
  const [search, setSearch] = useState("");
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restoreFile, setRestoreFile] = useState<LibraryItem | null>(null);
  const [error, setError] = useState("");
  const assets = useQuery({
    queryKey: ["recycle"],
    queryFn: () => api.get<RecycledItem[]>("/recycle"),
  });
  const reportSpaces =
    scope === "platform"
      ? []
      : (spaces.data ?? []).filter((space) => !spaceId || space.id === spaceId);
  const reports = useQuery({
    queryKey: ["recycle-reports", reportSpaces.map((s) => s.id)],
    enabled: !!spaces.data && scope !== "platform",
    queryFn: async () =>
      (
        await Promise.all(
          reportSpaces.map(async (space) => {
            let offset = 0;
            const result: LibraryItem[] = [];
            while (true) {
              const page = await api.get<LibraryPage>(
                `/spaces/${space.id}/files?trash=true&limit=200&offset=${offset}`,
              );
              result.push(...page.items);
              offset += page.items.length;
              if (offset >= page.total || !page.items.length) return result;
            }
          }),
        )
      ).flat(),
  });
  const folders = useQuery({
    queryKey: ["library-folders", restoreFile?.space_id],
    enabled: !!restoreFile,
    queryFn: () => api.get<LibraryItem[]>(`/spaces/${restoreFile!.space_id}/files/folders`),
  });
  const items = [
    ...(assets.data ?? []).map((item) => ({ ...item, report: null as LibraryItem | null })),
    ...(reports.data ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      space_id: item.space_id,
      expires_at: item.expires_at!,
      deleted_at: item.deleted_at!,
      error: "",
      report: item,
    })),
  ].filter(
    (item) =>
      (scope === "platform" ? !item.space_id : !spaceId || item.space_id === spaceId) &&
      item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  async function restore(item: (typeof items)[number]) {
    if (item.report) {
      setRestoreFile(item.report);
      return;
    }
    setRestoring(item.id);
    setError("");
    try {
      await api.request(`/recycle/${item.id}/restore`, { method: "POST" });
      await client.invalidateQueries();
      toast.success(translate("host:m_3617f737f437"));
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_89281a45e04f"));
    } finally {
      setRestoring(null);
    }
  }
  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Trash2 className="size-5" />
        <h1 className="text-lg font-semibold">{translate("host:m_ba35dc23b245")}</h1>
        <span className="text-muted-foreground text-sm">{translate("host:m_773c6d8903b4")}</span>
        <div className="ml-auto flex items-center gap-2">
          <Search className="size-4" />
          <Input
            aria-label={translate("host:m_af18a394bca1")}
            placeholder={translate("host:m_6ac5c1119482")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      {(error || assets.error || reports.error) && (
        <p role="alert" className="text-destructive text-sm">
          {error || assets.error?.message || reports.error?.message}
        </p>
      )}
      <Table
        containerClassName="min-h-0 flex-1 overflow-auto rounded-lg border"
        className="w-max min-w-full"
      >
        <TableHeader className="sticky top-0 z-10 [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
          <TableRow>
            <TableHead>{translate("host:m_d44e9b3d3b31")}</TableHead>
            <TableHead>{translate("host:m_ba40014ff496")}</TableHead>
            <TableHead>{translate("host:m_b0d53c3b5c4c")}</TableHead>
            <TableHead>{translate("host:m_a30f4559821f")}</TableHead>
            <TableHead>{translate("host:m_ed31fbb483ee")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>

          <AnimatePresence initial={false}>
            {items.map((item) => (
              <MotionRow
                key={`${item.kind}:${item.id}`}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.15, ease: "easeOut" }}
              >
                <TableCell className="max-w-80">
                  <span className="block truncate">
                    {localizedRecordField(item, "name", uiLocale)}
                  </span>
                  {item.error && (
                    <span className="text-destructive text-xs">
                      {translate("host:m_b9a2d6983447")}
                      {item.error}
                    </span>
                  )}
                  {managedByRepo(item) && (
                    <span className="text-muted-foreground block text-xs whitespace-normal">
                      {translate("common:codeRepo.platform.recycle.managedByRepo")}
                    </span>
                  )}
                </TableCell>
                <TableCell>{names[item.kind] || item.kind}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatInstant(item.deleted_at)}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatInstant(item.expires_at)}
                </TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={
                        !!restoring ||
                        managedByRepo(item) ||
                        Date.parse(item.expires_at) <= Date.now()
                      }
                      onClick={() => void restore(item)}
                    >
                      <RotateCcw /> {translate("host:m_e0534b8a4e46")}{" "}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        remove({
                          name: item.name,
                          path: item.report
                            ? `/spaces/${item.space_id}/files/${item.id}`
                            : `/recycle/${item.id}`,
                          body: item.report
                            ? { expected_revision: item.report.revision }
                            : undefined,
                          permanent: true,
                        })
                      }
                    >
                      <Trash2 /> {translate("host:m_7aa6d0ef5feb")}{" "}
                    </Button>
                  </div>
                </TableCell>
              </MotionRow>
            ))}
          </AnimatePresence>
          {!items.length &&
            (assets.isLoading || reports.isLoading) &&

            [0, 1, 2].map((n) => (
              <TableRow key={`skeleton-${n}`} aria-hidden>
                {[0, 1, 2, 3, 4].map((c) => (
                  <TableCell key={c}>
                    <Skeleton className="h-4 w-24" />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          {!items.length && !(assets.isLoading || reports.isLoading) && (
            <TableRow>
              <TableCell colSpan={5} className="text-muted-foreground h-32 text-center">
                {translate("host:m_351cbe0862c6")}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {restoreFile && (
        <FileDialog
          operation={{ kind: "restore", item: restoreFile }}
          base={`/spaces/${restoreFile.space_id}/files`}
          folder={null}
          folders={folders.data ?? []}
          onClose={() => setRestoreFile(null)}
          onDone={async () => {
            setRestoreFile(null);
            await client.invalidateQueries();
          }}
        />
      )}
    </div>
  );
}
