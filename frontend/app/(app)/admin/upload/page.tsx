"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CheckCircle2, FileSpreadsheet, XCircle } from "lucide-react";
import { Upload } from "@/components/icons/animated";
import Link from "next/link";
import { toast } from "sonner";

import { ColumnEditor } from "@/components/datasets/column-editor";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/animate-ui/components/radix/tabs";
import { FileDropzone } from "@/components/file-dropzone";
import { DataPreviewTable } from "@/components/uploads/data-preview-table";
import { DatasetPicker } from "@/components/uploads/dataset-picker";
import { DiffReview } from "@/components/uploads/diff-review";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useSpace } from "@/components/space-provider";
import { ApiError } from "@/lib/api";
import { canUpload } from "@/lib/builder-access";
import { saveResource, useCodeChange } from "@/lib/code-change";
import { useQueryClient } from "@tanstack/react-query";
import { ApplyDialog } from "@/components/code/apply-dialog";
import { ApplyProgress } from "@/components/code/apply-progress";
import { applyRequestsKey, isPendingRequest } from "@/components/code/request-notice";
import { applyInFlight, stashSaveMode } from "@/lib/code-apply";
import type { CodeApplyItem, CodeApplyRecord } from "@/lib/contracts.gen";
import { modelApplyText } from "@/lib/model-apply-text";
import { incrementalAllowed } from "@/lib/table-key";
import { nameFromFile, useNewCode } from "@/lib/new-code";
import { CodeValue } from "@/components/code-value";
import { confirmDialog } from "@/lib/confirm";
import type { DatasetColumn, SheetPreview, UploadCommit } from "@/lib/contracts.gen";
import {
  useCommitUpload,
  useDatasets,
  usePreviewUpload,
  useUploadDiff,
  useUploadJob,
  useVersionTableDetail,
  useVersions,
  useWhoAmI,
} from "@/lib/hooks";
import { cn } from "@/lib/utils";

const PREVIEW_ROWS = 200;







export default function UploadPage() {
  const { locale: uiLocale } = useLocale();

  const [screen, setScreen] = useState<"workspace" | "diff">("workspace");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [columns, setColumns] = useState<DatasetColumn[]>([]);
  const [keys, setKeys] = useState<string[]>([]);
  const [meta, setMeta] = useState({ id: "", name: "", table: "" });

  const filled = useRef("");
  const nameBox = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"full" | "incremental">("full");
  const [jobId, setJobId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<"current" | "incoming">("current");



  const datasets = useDatasets({ uploadedOnly: true });
  const existing = (datasets.data ?? []).find((d) => d.id === selectedId) ?? null;


  const canIncrement = existing
    ? incrementalAllowed(existing.primary_key)
    : incrementalAllowed(keys);
  const effectiveMode = canIncrement ? mode : "full";
  const preview = usePreviewUpload();


  const who = useWhoAmI();
  const { current: space, isLoading: spaceLoading } = useSpace();
  const spaceId = space?.id ?? null;
  const allowed = canUpload(who.data?.role, space?.permissions);

  const denied = !!who.data && !spaceLoading && !allowed;
  const commit = useCommitUpload();
  const diff = useUploadDiff();
  const job = useUploadJob(jobId);





  useEffect(() => {
    const status = job.data?.status;
    if (status === "success") {
      toast.success(translate("host:m_0d52989e98e3"), {
        description: translate("host:m_a71144d18a6d", {
          v0: job.data?.rows_written ?? 0,
          v1: job.data?.version_id ?? "",
        }),
      });
      setScreen("workspace");
      setFile(null);
      setJobId(null);
    } else if (status === "failed" || status === "skipped") {
      toast.error(
        status === "failed" ? translate("host:m_2a8a0c8675c8") : translate("host:m_3e732167e8d2"),
        {
          description: job.data?.error ?? translate("host:m_4af4331eb2a6"),
        },
      );
    }
  }, [job.data]);

  const versions = useVersions(existing ? existing.id : null);
  const currentVersionId = versions.data?.find((v) => v.is_current)?.version_id ?? null;
  const currentData = useVersionTableDetail(
    existing ? existing.id : null,
    currentVersionId,




    existing ? (existing.table ?? existing.id) : null,
    PREVIEW_ROWS,
    true,
  );

  const sheets = preview.data?.sheets ?? [];
  const sheet = useMemo(
    () => sheets.find((s) => s.name === sheetName) ?? null,
    [sheets, sheetName],
  );


  const sheetHeaders = useMemo(
    () => (sheet?.columns ?? []).map((c) => c.label || c.column),
    [sheet],
  );




  const resetPreview = preview.reset;










  useEffect(() => {
    setFile(null);
    setSheetName("");
    resetPreview();
    setColumns([]);
    setKeys([]);

    setMeta({ id: "", name: "", table: "" });
    setJobId(null);
    setPreviewTab("current");
  }, [selectedId, resetPreview]);

  const pick = (chosen: File) => {
    setFile(chosen);
    setJobId(null);
    preview.mutate(
      { file: chosen, spaceId, datasetId: existing?.id },
      {
        onSuccess: (result) => {
          const first = result.sheets?.[0];
          if (!first) return;
          useSheet(first);
          setPreviewTab("incoming");
          if (!existing) {
            const label = chosen.name.replace(/\.[^.]+$/, "");
            const before = filled.current;
            filled.current = label;

            const box = nameBox.current;
            const shown = box?.value;
            flushSync(() =>
              setMeta((m) => ({ id: "", name: nameFromFile(m.name, before, label), table: "" })),
            );

            if (box && box === document.activeElement && box.value !== shown) box.select();
          }
        },
        onError: (error) =>
          toast.error(translate("host:m_f7c6a5a06dc1"), {
            description:
              error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
          }),
      },
    );
  };

  const useSheet = (chosen: SheetPreview) => {
    setSheetName(chosen.name);
    if (!existing) {
      setColumns(chosen.columns ?? []);
      setKeys([(chosen.columns ?? [])[0]?.column].filter(Boolean) as string[]);
    }
  };



  useEffect(() => {
    if (!existing || !sheet) return;
    const byLabel = new Map((sheet.columns ?? []).map((c) => [c.label || c.column, c]));
    setColumns(
      (existing.columns ?? []).map((c) => ({
        ...c,
        label: byLabel.has(c.label || c.column) ? c.label || c.column : c.column,
      })),
    );
    setKeys(existing.primary_key ?? []);
    setMeta({ id: existing.id, name: existing.name, table: existing.table ?? "" });
  }, [existing, sheet]);


  useEffect(() => {
    if (existing || !sheet) return;
    setColumns(sheet.columns ?? []);
  }, [existing, sheet]);



  const buildPayload = (chosen: SheetPreview): UploadCommit => ({
    dataset_id: meta.id,
    name: meta.name,
    table: meta.table,
    sheet: chosen.name,
    primary_key: keys,
    columns: columns.map((c) => (keys.includes(c.column) ? { ...c, nullable: false } : c)),
    mode: effectiveMode,
    existing: Boolean(existing),

    ...(spaceId ? { space_id: spaceId } : {}),
  });

  const review = () => {
    if (!file || !sheet) return;
    setScreen("diff");
    diff.mutate(
      { file, payload: buildPayload(sheet) },
      {
        onError: (error) => {
          toast.error(translate("host:m_ef6b83fa5398"), {
            description:
              error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
          });
          setScreen("workspace");
        },
      },
    );
  };



  const code = useCodeChange();
  const [writing, setWriting] = useState(false);

  const direct = !!code.spaceId && stashSaveMode(code.apply, "table", "") === "stash";
  const client = useQueryClient();
  const [applyItem, setApplyItem] = useState<CodeApplyItem | null>(null);
  const [applying, setApplying] = useState<CodeApplyRecord | null>(null);
  const newCode = useNewCode("table");

  const [written, setWritten] = useState("");

  const sent = useRef("");

  const handedOver = (name: string) => {
    if (nameBox.current?.value === name) filled.current = name;
    newCode.reset();
  };

  const confirmNew = async () => {
    const same = (datasets.data ?? []).find((d) => d.name.trim() === meta.name.trim());
    return (
      !same ||
      (await confirmDialog({
        title: translate("host:m_fe468ea499c3", { v0: same.name }),
        description: translate("host:m_4212316d85c8"),
        confirmLabel: translate("host:m_d1757549ac9f"),
      }))
    );
  };
  const failed = (error: unknown) =>
    toast.error(translate("host:m_1440c7e23865"), {
      description: error instanceof Error ? error.message : translate("host:m_4af4331eb2a6"),
    });
  const tableDefinition = (id: string) => {
    const payload = buildPayload(sheet!);
    return {
      id,
      name: meta.name.trim(),
      table: meta.table,
      primary_key: payload.primary_key,
      columns: payload.columns,

      uploads: true,
    };
  };
  const applyTable = async () => {
    if (!sheet || !(await confirmNew())) return;
    try {

      const id = await newCode.get(meta.name, code.spaceId);
      setMeta((m) => ({ ...m, id }));
      setApplyItem({
        kind: "table",
        code: id,
        op: "save",
        definition: tableDefinition(id),
        base: {},
        directory: id,
      });
    } catch (error) {
      failed(error);
    }
  };
  const writeTable = async () => {
    if (!sheet || !code.spaceId || !(await confirmNew())) return;
    setWriting(true);
    try {
      const title =
        code.current?.title ?? translate("common:codeRepo.change.autoTitle", { name: meta.name });
      const into = await code.ensure(title);
      const saved = await newCode.create(meta.name, code.spaceId, (id) =>
        saveResource(code.spaceId, into, "table", id, {
          definition: tableDefinition(id),
          base: {},
          name: meta.name.trim(),
        }),
      );
      setMeta((m) => ({ ...m, id: saved.code }));
      setWritten(saved.code);
      handedOver(meta.name);
      await code.refresh();
      toast.success(translate("common:codeRepo.upload.tableWritten", { title }));
    } catch (error) {
      failed(error);
    } finally {
      setWriting(false);
    }
  };

  const submit = () => {
    if (!file || !sheet) return;
    commit.mutate(
      { file, payload: buildPayload(sheet) },
      {
        onSuccess: (created) => setJobId(created.job_id),
        onError: (error) => {
          toast.error(translate("host:m_1440c7e23865"), {
            description:
              error instanceof ApiError ? error.message : translate("host:m_4af4331eb2a6"),
          });
          setScreen("workspace");
        },
      },
    );
  };











  const incomingRows = useMemo(() => {
    if (!sheet) return [];
    const byLabel = new Map(columns.map((c) => [c.label || c.column, c.column]));

    return (sheet.rows ?? []).map((row) => {
      const mapped: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(row)) {
        const target = byLabel.get(key);
        if (target) mapped[target] = value;
      }
      return mapped;
    });
  }, [sheet, columns]);

  const columnTypes = useMemo(
    () => Object.fromEntries(columns.map((c) => [c.column, c.type])),
    [columns],
  );








  const currentColumnTypes = useMemo(() => {
    const cols = currentData.data?.columns ?? [];
    return Object.fromEntries(
      cols.map((c) => [
        c.name,
        (c.type.toLowerCase().includes("decimal") ? "decimal" : c.type) as DatasetColumn["type"],
      ]),
    );
  }, [currentData.data]);


  const canSubmit = (!!existing || Boolean(meta.name.trim())) && Boolean(file) && Boolean(sheet);

  if (screen === "diff" && sheet) {
    return (
      <div className="flex h-[calc(100vh-8rem)] flex-col gap-3">
        <PageHeader
          title={translate("host:m_8cad25e1688c")}
          description={translate("host:m_ab0d3b4c3c73")}
        />
        <DiffReview
          diff={diff.data ?? null}
          loading={diff.isPending}
          onBack={() => setScreen("workspace")}
          onConfirm={submit}
          confirming={commit.isPending}
        />
        {jobId && job.data ? <Result status={job.data} /> : null}
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col gap-3">
      <PageHeader
        title={translate("host:m_e5026085f8f9")}
        description={translate("common:codeRepo.platform.upload.description")}
      />
      {denied ? (
        <Alert>
          <AlertDescription>{translate("host:m_a8333e4cbc82")}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex min-h-0 flex-1 gap-3">
        <DatasetPicker
          datasets={datasets.data ?? []}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <Card>
            <CardContent>
              <FileDropzone
                accept=".xlsx,.xlsm,.csv,.txt,.parquet"
                icon={<FileSpreadsheet />}
                title={translate("common:codeRepo.platform.upload.drop")}
                hint={translate("common:codeRepo.platform.upload.formats")}
                fileName={file?.name}
                busy={preview.isPending}
                disabled={!allowed}
                onPick={pick}
              />
            </CardContent>
          </Card>

          {sheets.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground text-xs">
                {translate("host:m_b02781ee06c6")}
              </span>
              {sheets.map((s) => (
                <Button
                  key={s.name}
                  size="sm"
                  variant={s.name === sheetName ? "default" : "outline"}
                  onClick={() => useSheet(s)}
                >
                  {localizedRecordField(s, "name", uiLocale)}
                  <Badge
                    variant="secondary"
                    className="figure ml-1 h-4 rounded-sm px-1 text-[10px]"
                  >
                    {s.row_count}
                  </Badge>
                </Button>
              ))}
            </div>
          ) : null}

          <div className="grid min-h-0 flex-1 grid-rows-2 gap-3">
            <Card className="min-h-0 overflow-auto">
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="u-mode">{translate("host:m_fb0413772e2f")}</FieldLabel>
                    <Select value={effectiveMode} onValueChange={(v) => setMode(v as typeof mode)}>
                      <SelectTrigger id="u-mode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="full">{translate("host:m_11391157cbf5")}</SelectItem>
                        <SelectItem value="incremental" disabled={!canIncrement}>
                          {translate("host:m_8739a7f0b6b7")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <FieldDescription>
                      {!canIncrement
                        ? translate("host:m_72ff97c0aba7")
                        : effectiveMode === "full"
                          ? translate("host:m_b3b72e0eac91")
                          : translate("host:m_efcbd70ef68c")}
                    </FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="u-name">{translate("host:m_d44e9b3d3b31")}</FieldLabel>
                    <Input
                      id="u-name"
                      ref={nameBox}
                      disabled={Boolean(existing)}
                      value={meta.name}
                      onChange={(e) => setMeta({ ...meta, name: e.target.value, id: "" })}
                    />
                  </Field>
                </div>
                {!existing ? (
                  <Field>
                    <FieldLabel>{translate("host:m_4f41ce306521")}</FieldLabel>
                    <CodeValue id="u-id" code={meta.id} />
                  </Field>
                ) : (
                  <Link
                    href={`/admin/datasets/edit?id=${encodeURIComponent(existing.id)}`}
                    className="text-primary text-xs hover:underline"
                  >
                    {" "}
                    {translate("host:m_138be2a463d4")}{" "}
                  </Link>
                )}
                {columns.length > 0 ? (
                  <ColumnEditor
                    columns={columns}
                    primaryKey={keys}
                    onColumnsChange={setColumns}
                    onPrimaryKeyChange={(next) => {
                      setKeys(next);

                      if (!existing && !incrementalAllowed(next)) setMode("full");
                    }}
                    sheetHeaders={existing ? sheetHeaders : undefined}
                  />
                ) : (
                  <p className="text-muted-foreground text-xs">
                    {existing ? translate("host:m_534c7528de63") : translate("host:m_da205937758f")}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card className="min-h-0 overflow-hidden py-0">
              <Tabs
                value={previewTab}
                onValueChange={(v) => setPreviewTab(v as typeof previewTab)}
                className="flex h-full min-h-0 flex-col gap-0"
              >
                <TabsList className="m-2 w-fit shrink-0">
                  <TabsTrigger value="current" disabled={!existing}>
                    {" "}
                    {translate("host:m_7b308cf0ff37")}{" "}
                  </TabsTrigger>
                  <TabsTrigger value="incoming" disabled={!sheet}>
                    {" "}
                    {translate("host:m_59f7ff12fc19")}{" "}
                  </TabsTrigger>
                </TabsList>
                <TabsContent
                  value="current"
                  forceMount
                  className="min-h-0 flex-1 data-[state=inactive]:hidden"
                >
                  {currentData.isLoading ? (
                    <div className="flex h-full items-center justify-center">
                      <Spinner />
                    </div>
                  ) : (
                    <DataPreviewTable
                      rows={currentData.data?.sample ?? []}
                      columnTypes={currentColumnTypes}
                      totalRows={currentData.data?.total_rows}
                      truncated={currentData.data?.truncated}
                      emptyMessage={
                        existing
                          ? translate("host:m_b5474d0aeaa3")
                          : translate("host:m_4cdb69e0eae8")
                      }
                    />
                  )}
                </TabsContent>
                <TabsContent
                  value="incoming"
                  forceMount
                  className="min-h-0 flex-1 data-[state=inactive]:hidden"
                >
                  <DataPreviewTable
                    rows={incomingRows}
                    columnTypes={columnTypes}
                    emptyMessage={translate("host:m_955f0739adee")}
                  />
                </TabsContent>
              </Tabs>
            </Card>
          </div>

          <div className="flex items-center gap-2">
            {existing ? (
              <Button onClick={review} disabled={!canSubmit}>
                <Upload /> {translate("host:m_acfc4e74a650")}{" "}
              </Button>
            ) : (
              <>
                {direct ? (
                  <>
                    <Button
                      onClick={() => void applyTable()}
                      disabled={
                        !canSubmit ||
                        !!(applying && applyInFlight(applying)) ||
                        (!!meta.id && meta.id === written)
                      }
                      data-testid="upload-apply-table"
                    >
                      <Upload />{" "}
                      {code.apply.review
                        ? modelApplyText.submitRequest()
                        : translate("host:m_d72a6de3cae4")}
                    </Button>
                    {applying && (
                      <ApplyProgress
                        key={applying.id}
                        spaceId={code.spaceId}
                        record={applying}
                        onDone={(record) => {
                          setApplying(record);
                          if (record.state !== "applied") return;
                          handedOver(sent.current);
                          void datasets.refetch();
                          toast.success(translate("host:m_04e5689d37bc"));
                        }}
                      />
                    )}
                    <span className="text-muted-foreground text-xs">
                      {translate("host:m_98c024ea9e5e")}
                    </span>
                  </>
                ) : (
                  <>
                    <Button
                      onClick={() => void writeTable()}
                      disabled={!canSubmit || writing || (!!meta.id && meta.id === written)}
                    >
                      {writing ? <Spinner /> : <Upload />}{" "}
                      {translate("common:codeRepo.upload.writeTable")}
                    </Button>
                    <span className="text-muted-foreground text-xs">
                      {translate("common:codeRepo.upload.writeTableHint")}
                    </span>
                  </>
                )}
                {applyItem && (
                  <ApplyDialog
                    spaceId={code.spaceId}
                    name={meta.name}
                    item={applyItem}
                    request={code.apply.review}
                    onClose={() => setApplyItem(null)}
                    onQueued={(record) => {
                      setApplyItem(null);
                      void client.invalidateQueries({ queryKey: applyRequestsKey(code.spaceId) });
                      if (isPendingRequest(record)) {
                        setWritten(applyItem.code);
                        handedOver(meta.name);
                        toast.success(modelApplyText.submitted());
                        return;
                      }
                      sent.current = meta.name;
                      setApplying(record);
                      toast.success(modelApplyText.queued());
                    }}
                  />
                )}
              </>
            )}

            {!existing && !meta.name.trim() ? (
              <span className="text-muted-foreground text-xs">
                {" "}
                {translate("host:m_dfcc40bdc5f7")}{" "}
              </span>
            ) : keys.length === 0 && !existing ? (
              <span className="text-muted-foreground text-xs">
                {" "}
                {translate("host:m_6ddff984513d")}{" "}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function Result({
  status,
}: {
  status: {
    status: string;
    version_id?: string | null;
    rows_written?: number;
    error?: string | null;
  };
}) {
  const { locale: uiLocale } = useLocale();

  const done = status.status === "success";
  const failed = status.status === "failed";
  return (
    <Card className={cn("py-3", failed && "border-destructive/40")}>
      <CardContent className="flex items-center gap-2 px-4 text-sm">
        {done ? (
          <CheckCircle2 className="text-primary size-4" />
        ) : failed ? (
          <XCircle className="text-destructive size-4" />
        ) : (
          <Spinner />
        )}
        {done ? (
          <span>
            {" "}
            {translate("host:m_c11208137614")} <span className="figure">{status.rows_written}</span>{" "}
            {translate("host:m_8ea3d171b563")} <span className="figure">{status.version_id}</span>
          </span>
        ) : failed ? (
          <span className="text-destructive">{status.error}</span>
        ) : (
          <span className="text-muted-foreground">{translate("host:m_d27dcc185cd9")}</span>
        )}
      </CardContent>
    </Card>
  );
}
