"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Search, SquarePen, Table2 } from "lucide-react";
import { Download, Sparkles } from "@/components/icons/animated";
import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { VersionTableSample } from "@/components/datasets/version-table-sample";
import { LivePagePick } from "@/components/assistant/live-page-pick";
import type { CodeSelection } from "@/components/code/code-reader";
import { FileViewer } from "@/components/files/file-viewer";
import { HtmlFilePreview } from "@/components/assistant/html-file-preview";
import { DataAppViewer } from "@/components/explorers/data-app-viewer";
import { useSpace } from "@/components/space-provider";
import { useViewOnly } from "@/components/studio/view-only";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { localizedRecordField } from "@/i18n/record-text";
import { useLocale } from "@/i18n/provider";
import {
  LightdashDashboard,
  LightdashSavedChart,
  isLightdashRuntimeSupported,
} from "@/lightdash/adapter";
import { api } from "@/lib/api";
import { useResourceAccess } from "@/lib/authorization-hooks";
import type { AttachmentMeta } from "@/lib/assistant.gen";
import { assistantSessions } from "@/lib/assistant/hooks";
import { copyOf } from "@/lib/assistant/page-copy";
import { addSnippetToChat, snippetItem } from "@/lib/assistant/snippet";
import { t } from "@/lib/assistant/text";
import type {
  DatasetCollectionRecord,
  PublishedSemanticModel,
  ReportFile,
} from "@/lib/contracts.gen";
import { formatBytes, saveToDownloadCenter } from "@/lib/download-center";
import { ot } from "@/lib/office/text";
import { editableOnline, useOpenOfficeAttachment } from "@/lib/office/use-open-office";
import { formatInstant } from "@/lib/format";
import { isBinary, viewerFor } from "@/lib/file-viewer";
import { useReportIndex } from "@/lib/report-code";
import { shareLinkUrl } from "@/lib/space-link";
import { useCollectionSnapshots } from "@/lib/hooks";
import { viewQuestions } from "@/lib/studio/prompts";
import { st } from "@/lib/studio/text";
import { cn } from "@/lib/utils";


export function DetailShell({
  title,
  code,
  actions,
  aside,
  flush = false,
  children,
}: {
  title: string;
  code?: string;
  actions?: ReactNode;
  aside?: ReactNode;

  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="@container flex h-full min-h-0">
      {aside}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-start gap-3 border-b px-5 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-medium" title={title}>
              {title}
            </h2>
            {code ? (
              <p className="text-muted-foreground truncate font-mono text-xs">{code}</p>
            ) : null}
          </div>
          {actions}
        </div>
        {flush ? (
          <div className="bg-background min-h-0 flex-1 overflow-hidden">{children}</div>
        ) : (
          <div className="bg-muted/30 min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        )}
      </div>
    </div>
  );
}

export function Card({
  title,
  extra,
  children,
  className,
}: {
  title: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("bg-card mb-4 rounded-xl border", className)}>
      <div className="flex min-h-11 items-center gap-2 border-b px-4 py-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <div className="ml-auto flex items-center gap-2">{extra}</div>
      </div>
      {children}
    </section>
  );
}

export function InfoGrid({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 px-4 py-3 text-sm @2xl:grid-cols-[auto_1fr_auto_1fr]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 truncate">{value || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function FieldSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative w-44">
      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" />
      <Input
        className="h-7 pl-7 text-xs"
        value={value}
        placeholder={st.searchFields()}
        aria-label={st.searchFields()}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export const matches = (q: string, ...texts: (string | null | undefined)[]) =>
  !q || texts.some((text) => text?.toLocaleLowerCase().includes(q.toLocaleLowerCase()));


export function ViewDetail({
  model,
  viewName,
  onAsk,
}: {
  model: PublishedSemanticModel | undefined;
  viewName: string;
  onAsk: (text: string) => void;
}) {
  const { locale } = useLocale();
  const [query, setQuery] = useState("");

  const viewOnly = useViewOnly();
  const view = model?.members.find((v) => v.name === viewName);
  if (!model || !view) return <Missing />;
  const label = localizedRecordField(view, "title", locale) || view.name;
  const text = (m: { label: string; description?: string }) => ({
    label: localizedRecordField(m, "label", locale) || m.label,
    description: localizedRecordField(m, "description", locale),
  });
  const fields = [
    ...view.dimensions.map((m) => ({ ...m, ...text(m), role: st.dimension() })),
    ...view.measures.map((m) => ({ ...m, ...text(m), role: st.measure() })),
  ];
  const shown = fields.filter((f) => matches(query, f.name, f.label, f.description));
  const asks = viewQuestions(
    {
      label,
      measures: view.measures.map(text),
      dimensions: view.dimensions.map((d) => ({ ...text(d), type: d.type })),
    },
    { trend: t.exampleTrend, top: t.exampleTop, definition: st.askDefinition },
  );
  return (
    <DetailShell
      title={label}
      code={`${model.id}.${view.name}`}
      actions={
        <Button asChild size="sm" variant="outline">
          <Link
            href={`/explore?model=${encodeURIComponent(model.id)}&view=${encodeURIComponent(view.name)}`}
          >
            <ExternalLink /> {st.openInExplore()}
          </Link>
        </Button>
      }
    >
      <Card title={st.basicInfo()}>
        <InfoGrid
          rows={[
            [st.semanticModel(), localizedRecordField(model, "name", locale) || model.id],
            [st.view(), label],
            [st.timezone(), model.timezone],
            [st.fieldCount(), String(fields.length)],
          ]}
        />
        {localizedRecordField(view, "description", locale) ? (
          <p className="text-muted-foreground border-t px-4 py-3 text-sm whitespace-pre-wrap">
            {localizedRecordField(view, "description", locale)}
          </p>
        ) : null}
      </Card>
      {asks.length && !viewOnly ? (
        <Card title={st.tryAsking()}>
          <div className="flex flex-wrap gap-2 px-4 py-3" data-slot="view-questions">
            {asks.map((ask) => (
              <Button
                key={ask}
                type="button"
                size="sm"
                variant="secondary"
                className="h-auto rounded-full py-1.5 text-left whitespace-normal"
                onClick={() => onAsk(ask)}
              >
                <Sparkles className="text-primary" /> {ask}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}
      <Card
        title={
          <>
            {st.fields()}{" "}
            <span className="text-muted-foreground text-xs font-normal">
              {st.fieldTotal(fields.length)}
            </span>
          </>
        }
        extra={<FieldSearch value={query} onChange={setQuery} />}
      >
        <FieldTable
          head={[st.fieldName(), st.fieldLabel(), st.fieldKind(), st.fieldType(), st.fieldNote()]}
          rows={shown.map((f) => [
            <span key="n" className="font-mono text-xs">
              {f.name.split(".").pop()}
            </span>,
            <span key="l" className="whitespace-nowrap">
              {f.label}
            </span>,
            <Badge key="r" variant={f.role === st.measure() ? "secondary" : "outline"}>
              {f.role}
            </Badge>,
            <span key="t" className="text-muted-foreground font-mono text-xs">
              {[f.type, f.agg_type, f.format].filter(Boolean).join(" · ")}
            </span>,
            <span key="d" className="text-muted-foreground">
              {f.description || "-"}
            </span>,
          ])}
        />
      </Card>
    </DetailShell>
  );
}

export function FieldTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  if (rows.length === 0)
    return <p className="text-muted-foreground px-4 py-6 text-center text-xs">{st.noMatch()}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground border-b text-left text-xs">
            {head.map((h) => (
              <th key={h} className="px-4 py-2 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b last:border-0">
              {row.map((cell, j) => (
                <td key={j} className="max-w-72 px-4 py-2 align-top break-words">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Missing() {
  return (
    <div className="text-muted-foreground flex h-full items-center justify-center p-8 text-sm">
      {st.missingAsset()}
    </div>
  );
}


export function DatasetDetail({ record }: { record: DatasetCollectionRecord | undefined }) {
  const { locale } = useLocale();
  const tables = record?.draft.tables ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const snapshots = useCollectionSnapshots(record?.draft.id ?? null);
  if (!record) return <Missing />;
  const table = tables.find((t) => t.id === picked) ?? tables[0];
  const current = snapshots.data?.find((s) => s.current);
  const used = table ? current?.tables?.[table.id] : undefined;
  const name = localizedRecordField(record.draft, "name", locale) || record.draft.id;
  const columns = (table?.columns ?? []).filter((c) =>
    matches(query, c.column, c.label, c.description),
  );
  return (
    <DetailShell
      title={name}
      code={record.draft.id}
      aside={
        <nav
          aria-label={st.tables()}
          className="hidden w-44 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-2 @2xl:flex"
        >
          <p className="text-muted-foreground px-2 pt-1 pb-1.5 text-xs font-medium">
            {st.tables()} · {tables.length}
          </p>
          {tables.map((t) => (
            <button
              key={t.id}
              type="button"
              className={cn(
                "hover:bg-muted flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-sm",
                t.id === table?.id && "bg-muted font-medium",
              )}
              title={t.id}
              onClick={() => setPicked(t.id)}
            >
              <Table2 className="text-muted-foreground size-3.5 shrink-0" />
              <span className="truncate">{localizedRecordField(t, "name", locale) || t.id}</span>
            </button>
          ))}
        </nav>
      }
    >
      <Card title={st.basicInfo()}>
        <InfoGrid
          rows={[
            [
              st.code(),
              <span key="c" className="font-mono text-xs">
                {record.draft.id}
              </span>,
            ],
            [st.tableCount(), String(tables.length)],
            [
              st.liveVersion(),
              current
                ? `#${current.number} · ${formatInstant(current.finished_at ?? current.created_at)}`
                : st.noVersion(),
            ],
            [st.tags(), (record.draft.tags ?? []).join("、")],
          ]}
        />
        {localizedRecordField(record.draft, "description", locale) ? (
          <p className="text-muted-foreground border-t px-4 py-3 text-sm whitespace-pre-wrap">
            {localizedRecordField(record.draft, "description", locale)}
          </p>
        ) : null}
      </Card>
      {table ? (
        <>

          <div
            className={cn("mb-3 flex flex-wrap gap-1 @2xl:hidden", tables.length < 2 && "hidden")}
          >
            {tables.map((t) => (
              <Button
                key={t.id}
                size="xs"
                variant={t.id === table.id ? "secondary" : "ghost"}
                onClick={() => setPicked(t.id)}
              >
                {localizedRecordField(t, "name", locale) || t.id}
              </Button>
            ))}
          </div>
          <Card
            title={
              <>
                {localizedRecordField(table, "name", locale) || table.id}{" "}
                <span className="text-muted-foreground text-xs font-normal">
                  {st.fieldTotal(table.columns?.length ?? 0)}
                </span>
              </>
            }
            extra={<FieldSearch value={query} onChange={setQuery} />}
          >
            <FieldTable
              head={[st.fieldName(), st.fieldLabel(), st.fieldType(), st.fieldNote()]}
              rows={columns.map((c) => [
                <span key="n" className="font-mono text-xs">
                  {c.column}
                </span>,
                <span key="l" className="whitespace-nowrap">
                  {localizedRecordField(c, "label", locale) || c.label || "-"}
                </span>,
                <Badge key="t" variant="outline" className="font-mono">
                  {c.type}
                </Badge>,
                <span key="d" className="text-muted-foreground">
                  {localizedRecordField(c, "description", locale) || "-"}
                </span>,
              ])}
            />
          </Card>
          <Card title={st.dataPreview()}>
            {used ? (
              <div className="flex h-[30rem] min-h-0 flex-col p-3" data-slot="dataset-preview">
                <VersionTableSample
                  assetId={used.asset_id}
                  versionId={used.version_id}
                  number={current!.number}
                  imported={used.origin === "imported"}
                />
              </div>
            ) : (
              <p className="text-muted-foreground px-4 py-6 text-center text-xs">
                {snapshots.isPending ? st.loading() : st.noVersion()}
              </p>
            )}
          </Card>
        </>
      ) : null}
    </DetailShell>
  );
}

const htmlOf = (definition: unknown): string =>
  (definition as { config?: { html?: string } } | null | undefined)?.config?.html ?? "";









function DataAppLive({
  html,
  id,
  label,
  spaceId,
  copies,
  onOpenCopy,
}: {
  html: string;
  id: string;
  label: string;
  spaceId: string;
  copies?: Parameters<typeof copyOf>[0];
  onOpenCopy?: (id: string) => void;
}) {
  const viewOnly = useViewOnly();
  const resource = useReportIndex().byId?.get(id);
  const access = useResourceAccess(viewOnly ? "" : spaceId, "report", id);
  if (viewOnly || !resource || resource.kind !== "dataapp")
    return <DataAppViewer html={html} reportId={id} />;
  return (
    <LivePagePick
      html={html}
      reportId={id}
      canEdit={access.data?.allowed_actions.includes("edit")}
      page={{ spaceId, code: resource.code, name: resource.name || label }}
      copyId={copyOf(copies, resource.code)}
      onOpenCopy={onOpenCopy}
    />
  );
}

export function ReportView({
  kind,
  id,
  label,
  spaceId,
  copies,
  onOpenCopy,
}: {
  kind: "chart" | "dashboard" | "dataapp";
  id: string;
  label: string;
  spaceId?: string;

  copies?: Parameters<typeof copyOf>[0];
  onOpenCopy?: (id: string) => void;
}) {
  const { current, spaces } = useSpace();
  const space = spaceId ? spaces.find((s) => s.id === spaceId) : current;
  const file = useQuery({
    queryKey: ["studio-report-file", space?.id, id],
    enabled: !!space && kind === "dataapp",
    queryFn: () =>
      api.get<ReportFile>(
        `/spaces/${encodeURIComponent(space!.id)}/files/${encodeURIComponent(id)}?published=true`,
      ),
    retry: false,
  });
  if (!space) return spaceId && spaces.length ? <Missing /> : null;
  const body =
    kind === "dataapp" ? (
      file.isPending ? (
        <Skeleton className="m-4 h-64" />
      ) : file.isError ? (
        <p className="text-destructive p-6 text-sm">{file.error.message}</p>
      ) : (
        <DataAppLive
          html={htmlOf(file.data?.document)}
          id={id}
          label={label}
          spaceId={space.id}
          copies={spaceId ? undefined : copies}
          onOpenCopy={onOpenCopy}
        />
      )
    ) : !isLightdashRuntimeSupported() ? (
      <p className="text-muted-foreground p-6 text-sm">{st.runtimeUnsupported()}</p>
    ) : kind === "chart" ? (
      <LightdashSavedChart space={space} fileId={id} readOnly />
    ) : (
      <div className="min-h-0 flex-1 overflow-y-auto [&>.lightdash-root]:min-h-full">
        <LightdashDashboard space={space} fileId={id} readOnly />
      </div>
    );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-5 py-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium" title={label}>
          {label}
        </h2>
        <Button asChild size="sm" variant="outline">
          <Link
            href={
              spaceId
                ? shareLinkUrl("", `/reports?file=${encodeURIComponent(id)}`, spaceId)
                : `/reports?file=${encodeURIComponent(id)}`
            }
          >
            <ExternalLink /> {st.openInReports()}
          </Link>
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col" data-slot="studio-report">
        {body}
      </div>
    </div>
  );
}





export function FileView({
  sessionId,
  meta,
  onOpenArtifact,
  onOpenPage,
  onAddToChat,
}: {
  sessionId: string | null;
  meta: AttachmentMeta | undefined;

  onOpenPage?: (id: string) => void;

  onOpenArtifact?: (id: string) => void;

  onAddToChat?: (selection: CodeSelection) => void;
}) {
  useLocale();
  const office = useOpenOfficeAttachment();
  const viewer = meta
    ? viewerFor({ name: meta.name, size: meta.size, mediaType: meta.media_type })
    : null;
  const wantsText = !!viewer && !["image", "pdf", "office", "too-large"].includes(viewer.kind);

  const text = useQuery({
    queryKey: ["assistant", "attachment-text", sessionId, meta?.id, meta?.has_text],
    enabled: !!sessionId && wantsText,
    queryFn: async (): Promise<{ text: string | null; binary?: boolean }> => {
      if (meta!.has_text) return assistantSessions.attachmentText(sessionId!, meta!.id);
      const bytes = new Uint8Array(
        await (await assistantSessions.attachmentRaw(sessionId!, meta!.id)).arrayBuffer(),
      );
      if (isBinary(bytes)) return { text: null, binary: true };
      try {
        return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
      } catch {
        return { text: null, binary: true };
      }
    },
    retry: false,
  });
  const loadBlob = useCallback(
    () => assistantSessions.attachmentRaw(sessionId!, meta!.id),
    [sessionId, meta],
  );
  if (!sessionId || !meta) return <Missing />;
  const download = async () => {
    try {
      const blob = await assistantSessions.attachmentRaw(sessionId, meta.id);
      await saveToDownloadCenter(blob, meta.name, meta.media_type);
    } catch (error) {
      toast.error(
        t.attachmentDownloadFailed(error instanceof Error ? error.message : String(error)),
      );
    }
  };
  const openOffice =
    onOpenArtifact && editableOnline(meta.name)
      ? () => void office.open(sessionId, { id: meta.id, name: meta.name }, onOpenArtifact)
      : undefined;
  return (
    <DetailShell
      title={meta.name}
      code={`${meta.media_type} · ${formatBytes(meta.size)}`}
      flush
      actions={
        <>
          {openOffice ? (
            <Button
              size="sm"
              disabled={office.busy !== null}
              data-action="office-edit-online"
              onClick={openOffice}
            >
              <SquarePen /> {ot.editOnline()}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void download()}>
            <Download /> {t.downloadOriginal()}
          </Button>
        </>
      }
    >
      <FileViewer
        name={meta.name}
        size={meta.size}
        mediaType={meta.media_type}
        text={!wantsText ? null : text.data ? text.data.text : text.isError ? null : undefined}
        binary={text.data?.binary}
        loadBlob={loadBlob}
        onOpenOffice={openOffice}
        onDownload={() => void download()}
        htmlPreview={(html) => (
          <HtmlFilePreview
            sessionId={sessionId}
            attachment={{ id: meta.id, name: meta.name }}
            html={html}
            onOpenArtifact={onOpenPage}
          />
        )}
        onAddToChat={
          onAddToChat ??

          (meta.has_text
            ? (sel) =>
                addSnippetToChat(
                  snippetItem(
                    { source: "attachment", attachmentId: meta.id, name: meta.name },
                    sel.lines,
                    sel.text,
                  ),
                )
            : undefined)
        }
      />
    </DetailShell>
  );
}
