"use client";
import { StashResumeDialog } from "@/components/code/stash-resume";
import { useNewCode } from "@/lib/new-code";
import { ElementSettingsButton } from "@/components/spaces/element-settings-button";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { usePageTabTitle } from "@/components/page-tabs-provider";
import { useUnsavedGuard } from "@/components/use-unsaved-guard";
import { KeepAlive, discardKeptOnLeave, useKeptTabKey } from "@/components/keep-alive";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Boxes, Layers, Save, Share2 } from "lucide-react";
import { toast } from "sonner";

import { CollectionReferences } from "@/components/datasets/collection-references";
import { DatasetForm } from "@/components/datasets/dataset-form";
import { retypedColumns } from "@/lib/sheet-convert";
import { VersionPanel } from "@/components/storage/version-panel";
import { Button } from "@/components/ui/button";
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
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/animate-ui/components/radix/tabs";
import { ApiError } from "@/lib/api";
import type { DatasetSpec } from "@/lib/contracts.gen";
import { formatVersionId } from "@/lib/format";
import {
  useDatasetCollections,
  useShareDataset,
  useVersionTableDetail,
  useVersions,
} from "@/lib/hooks";
import { DraftBar } from "@/components/code/draft-bar";
import { ApplyDialog } from "@/components/code/apply-dialog";
import {
  applyRequestsKey,
  isPendingRequest,
  RequestNotice,
} from "@/components/code/request-notice";
import { StashBar } from "@/components/code/stash-bar";
import { applyInFlight, stashSaveMode } from "@/lib/code-apply";
import { deleteStash, getStash, sameDefinition, useAdoptDraft, useStash } from "@/lib/code-stash";
import type { CodeApplyItem, CodeApplyRecord } from "@/lib/contracts.gen";
import { modelApplyText } from "@/lib/model-apply-text";
import { useQueryClient } from "@tanstack/react-query";
import {
  baseOf,
  errorsOf,
  liveIsApplied,
  saveResource,
  useCodeRepo,
  useCodeResource,
} from "@/lib/code-change";

import { useDatasetAsset } from "@/lib/asset-hooks";
import { StorageTargetPanel } from "@/components/datasets/storage-target-panel";
import { useBuilderAccess } from "@/lib/builder-access-hooks";
import { tabKeyFor } from "@/lib/page-tabs";
import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { confirmDialog } from "@/lib/confirm";

const BLANK: DatasetSpec = {
  id: "",
  name: "",
  description: "",
  table: "",
  primary_key: [],
  columns: [{ column: "", label: "", type: "string", nullable: true }],
  retention: { keep_all_days: 7, keep_daily_days: 90, keep_monthly_months: 24 },
  enabled: true,
};











function Workspace({
  id,
  isNew,
  version,
  space,
}: {
  id: string;
  isNew: boolean;
  version: string | null;
  space: string | null;
}) {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  const keptKey = useKeptTabKey();
  const asset = useDatasetAsset(isNew ? null : id);
  const { current: workspaceSpace } = useSpace();
  const repo = useCodeRepo();
  const newCode = useNewCode("table");


  const internalRow = asset.data?.dataset.origin === "dataset_internal";
  const code = useCodeResource("table", isNew || internalRow || asset.isPending ? null : id);
  const document = code.data;
  const [saving, setSaving] = useState(false);


  const [base, setBase] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    if (base === null && document !== undefined) setBase(baseOf(document));
  }, [base, document]);


  const [tab, setTab] = useState(version ? "data" : "basic");
  const [draft, setDraft] = useState<DatasetSpec | null>(null);
  const [baseline, setBaseline] = useState("");
  const dirty = draft !== null && JSON.stringify(draft) !== baseline;

  const owner =
    asset.data?.dataset.origin === "dataset_internal" ? asset.data.dataset.owner_dataset_id : null;
  const internal = !!owner;
  const tableAccess = useBuilderAccess(
    "table",
    isNew || internal ? "" : id,
    isNew ? (space ?? workspaceSpace?.id) : asset.data?.dataset.space_id,
  );
  const ownerAccess = useBuilderAccess("collection", owner ?? "", asset.data?.dataset.space_id);
  const access = internal ? ownerAccess : tableAccess;
  const collections = useDatasetCollections();
  const ownerName = collections.data?.find((c) => c.draft.id === owner)?.draft.name ?? owner ?? "";
  const share = useShareDataset();

  const ownSpace =
    !!workspaceSpace && (isNew || (asset.data?.dataset.space_id ?? null) === workspaceSpace.id);
  const canEdit = !internal && ownSpace && repo.canEdit && !workspaceSpace?.archived;
  const canPreview = !isNew && (internal ? ownerAccess.can("view") : access.can("preview"));

  const canSeeStorage = !isNew && access.isAdmin && canEdit;
  const showData = isNew || canPreview;

  const shownTab =
    (tab === "data" && !showData) || (tab === "storage" && !canSeeStorage) ? "basic" : tab;



  const direct = canEdit && stashSaveMode(code.change.apply, "table", isNew ? "" : id) === "stash";
  const stashing = direct && !isNew;


  const source = (document?.definition as DatasetSpec | null | undefined) ?? asset.data?.dataset;

  const stash = useStash(
    code.change.spaceId,
    id,
    stashing,
    "table",
    source ? (stashed) => !sameDefinition(stashed, source) : null,
  );
  useAdoptDraft({
    spaceId: code.change.spaceId,
    kind: "table",
    code: id,
    enabled:
      canEdit &&
      !isNew &&
      (code.change.apply.modelReady || code.change.apply.review) &&
      code.change.apply.inDraft.has(`table:${id}`) &&
      code.change.current?.status === "open",
    refresh: code.change.refresh,
  });
  useUnsavedGuard(dirty && !(stashing && stash.status.kind === "saved"));
  usePageTabTitle(draft?.name || (isNew ? translate("host:m_50ef2f4cf6a4") : undefined));

  const loaded = isNew || internalRow || !code.isPending;
  useEffect(() => {
    if (isNew && draft === null) {
      const next = { ...BLANK, space_id: space ?? workspaceSpace?.id };
      setDraft(next);
      setBaseline(JSON.stringify(next));
    } else if (
      !isNew &&
      loaded &&
      source &&
      (draft === null || JSON.stringify(draft) === baseline)
    ) {
      if (JSON.stringify(source) === baseline) return;
      setDraft(source);
      setBaseline(JSON.stringify(source));
      setBase(baseOf(document));
    }
  }, [draft, baseline, isNew, loaded, source, document, space, workspaceSpace?.id]);


  const client = useQueryClient();
  const askResume = stash.ask;
  const [applyItem, setApplyItem] = useState<CodeApplyItem | null>(null);
  const [applying, setApplying] = useState<CodeApplyRecord | null>(null);

  const submittedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!stashing || !stash.writer || askResume || !draft) return;
    if (!dirty && !stash.writer.touched) return;
    stash.writer.schedule(draft, base ?? baseOf(document));
  }, [stashing, stash.writer, askResume, dirty, draft, base, document]);
  const resumeStash = () => {
    const saved = stash.stash;
    if (!saved) return;
    setDraft(saved.definition as unknown as DatasetSpec);
    setBase(saved.base);
    stash.settle();
  };
  const dropStash = async () => {
    await deleteStash(code.change.spaceId, "table", id);
    stash.writer?.reset();
    stash.settle();
  };

  const reloadLive = async () => {
    await Promise.all([code.refetch(), asset.refetch()]);
    setBase(null);
    setDraft(null);
    setBaseline("");
  };

  const versions = useVersions(isNew ? null : id);

  const list = versions.data ?? [];
  const current =
    (version ? list.find((v) => v.version_id === version) : undefined) ??
    list.find((v) => v.is_current) ??
    null;
  const table = draft?.table || draft?.id || "";
  const preview = useVersionTableDetail(
    isNew || !canPreview ? null : id,
    current?.version_id ?? null,
    current ? table : null,
  );

  if ((asset.isLoading && !draft) || access.pending)
    return <Skeleton className="h-[70vh] w-full" />;
  if (!draft) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Boxes />
          </EmptyMedia>
          <EmptyTitle>{translate("host:m_f66aa30e4a75")}</EmptyTitle>
          <EmptyDescription>
            <Link href="/admin/datasets" className="text-primary underline underline-offset-2">
              {" "}
              {translate("host:m_1e9673660ce1")}{" "}
            </Link>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const shareInternal = async () => {
    if (!internal || share.isPending) return;
    const ok = await confirmDialog({
      title: translate("common:datasets.internal.confirmTitle"),
      description: translate("common:datasets.internal.confirmBody"),
      confirmLabel: translate("common:datasets.internal.share"),
    });
    if (!ok) return;
    share.mutate(id, {
      onSuccess: () => toast.success(translate("common:datasets.internal.shared")),
      onError: (error) =>
        toast.error(translate("common:datasets.internal.shareFailed"), {
          description: error instanceof ApiError ? error.message : undefined,
        }),
    });
  };

  const submit = async () => {
    if (!canEdit || saving || !workspaceSpace) return;
    setSaving(true);
    try {
      const title =
        code.change.current?.title ??
        translate("common:codeRepo.change.autoTitle", { name: draft.name || draft.id });
      const into = await code.change.ensure(title);
      const save = (id: string) =>
        saveResource(workspaceSpace.id, into, "table", id, {
          definition: { ...draft, id },
          base: base ?? {},
          name: draft.name,
        });

      const saved = isNew
        ? await newCode.create(draft.name, workspaceSpace.id, save)
        : await save(draft.id);
      setBase(baseOf(saved));
      await code.change.refresh();
      const next = (saved.definition as DatasetSpec | null) ?? draft;
      setDraft(next);
      setBaseline(JSON.stringify(next));
      toast.success(translate("common:codeRepo.change.saved", { title }));
      if (isNew) {

        if (keptKey) discardKeptOnLeave(keptKey);
        router.replace(`/admin/datasets/edit?id=${encodeURIComponent(saved.code)}`);
      }
    } catch (error) {
      toast.error(translate("host:m_6309a3bb5ba4"), {
        description: error instanceof Error ? error.message : translate("host:m_4af4331eb2a6"),
      });

      if (error instanceof ApiError && error.status === 409) {
        setBase(null);
        void code.change.refresh();
      }
    } finally {
      setSaving(false);
    }
  };
  const openApply = async () => {
    if (!canEdit) return;
    let id = draft.id;
    if (isNew) {
      try {

        id = await newCode.get(draft.name, workspaceSpace?.id);
      } catch (error) {
        toast.error(translate("host:m_6309a3bb5ba4"), {
          description: error instanceof Error ? error.message : undefined,
        });
        return;
      }
      setDraft({ ...draft, id });
    }
    await stash.writer?.flush();
    submittedRef.current = JSON.stringify({ ...draft, id });
    setApplyItem({
      kind: "table",
      code: id,
      op: "save",
      definition: { ...draft, id } as unknown as Record<string, unknown>,
      base: isNew ? {} : (base ?? baseOf(document)),

      ...(isNew || !document ? { directory: id } : {}),
    });
  };
  const applyDone = (record: CodeApplyRecord) => {
    setApplying(record);
    if (record.state !== "applied") return;
    if (isNew) {
      stash.writer?.reset();
      if (keptKey) discardKeptOnLeave(keptKey);

      const made = record.resources.find((r) => r.kind === "table")?.code ?? draft.id;
      router.replace(`/admin/datasets/edit?id=${encodeURIComponent(made)}`);
      return;
    }


    const writer = stash.writer;
    const submitted = submittedRef.current;
    void (async () => {
      await writer?.flush();
      const kept = await getStash(code.change.spaceId, "table", id).catch(() => undefined);
      if (kept === null) writer?.reset();
      const [{ data, isError }] = await Promise.all([code.refetch(), asset.refetch()]);
      if (isError || !data) return;
      if (!(await liveIsApplied(code.change.spaceId, "table", id, record.candidate_commit, data)))
        return;
      const incoming = data.definition as unknown as DatasetSpec;
      setBase(baseOf(data));
      setBaseline(JSON.stringify(incoming));
      setDraft((current) => (JSON.stringify(current) === submitted ? incoming : current));
    })();
  };
  const discardMine = () => {
    stash.settle();
    void deleteStash(code.change.spaceId, "table", id)
      .then(() => stash.writer?.reset())
      .finally(() => void reloadLive());
  };
  const issues = errorsOf(document);
  const unnamed = isNew && !draft.name.trim();

  const retyped =
    !isNew && draft.uploads && source
      ? retypedColumns(source.columns ?? [], draft.columns ?? [])
      : [];

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2">
          <Button variant="ghost" size="icon" className="mt-0.5 size-8" asChild>
            <Link href="/admin/datasets" aria-label={translate("host:m_5a46bf923bd7")}>
              <ArrowLeft />
            </Link>
          </Button>
          <div>
            <h1 className="font-heading flex items-center gap-2 text-lg font-medium">
              {draft.name || (isNew ? translate("host:m_968c76906449") : draft.id)}
            </h1>
            <p className="figure text-muted-foreground text-xs">
              {draft.id || translate("host:m_a233b939a775")}
              {current
                ? current.is_current
                  ? translate("host:m_bd2acd39db1f", { v0: formatVersionId(current.version_id) })
                  : ` · ${translate("host:m_a6bdc4efddb0")}${translate("host:m_4f209cde197b", { v0: formatVersionId(current.version_id) })}`
                : translate("host:m_2ee2acca6007")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">

          {!isNew && asset.data && (
            <ElementSettingsButton
              kind="table"
              id={id}
              name={draft.name || id}
              space={workspaceSpace ?? undefined}
            />
          )}
          {direct ? (
            <>
              {stashing && (
                <RequestNotice
                  spaceId={code.change.spaceId}
                  kind="table"
                  code={id}
                  since={stash.status.kind === "saved" ? stash.status.at : null}
                />
              )}
              <StashBar
                spaceId={code.change.spaceId}
                status={stash.status}
                applying={applying}
                onApplyDone={applyDone}
                onUseTheirs={() => {
                  if (stash.status.kind !== "conflict" || !stash.status.theirs) return;
                  const theirs = stash.status.theirs;
                  setDraft(theirs.definition as unknown as DatasetSpec);
                  setBase(theirs.base);
                  stash.writer?.adopt(theirs);
                }}
                onKeepMine={() => void stash.writer?.overwrite(draft, base ?? baseOf(document))}
              />
              <Button
                variant="outline"
                data-testid="table-apply"
                onClick={() => void openApply()}
                disabled={
                  unnamed ||
                  askResume ||
                  !(dirty || (!isNew && !document)) ||
                  !!(applying && applyInFlight(applying))
                }
              >
                <Save />
                {code.change.apply.review
                  ? modelApplyText.submitRequest()
                  : modelApplyText.applyLabel()}
              </Button>
            </>
          ) : (
            <>

              <Button
                variant="outline"
                onClick={() => void submit()}
                disabled={!canEdit || saving || unnamed}
              >
                {saving ? <Spinner /> : <Save />} {translate("common:codeRepo.reports.save")}
              </Button>

              <DraftBar resource={draft?.id ? { kind: "table", code: draft.id } : undefined} />
            </>
          )}
        </div>
      </div>
      {askResume && stash.stash && (
        <StashResumeDialog
          updatedAt={stash.stash.updated_at}
          onKeep={resumeStash}
          onDrop={dropStash}
        />
      )}
      {applyItem && (
        <ApplyDialog
          spaceId={code.change.spaceId}
          name={draft.name || draft.id}
          item={applyItem}
          request={code.change.apply.review}
          onDiscardMine={stashing ? discardMine : undefined}
          onClose={() => setApplyItem(null)}
          onQueued={(record) => {
            setApplyItem(null);
            void client.invalidateQueries({ queryKey: applyRequestsKey(code.change.spaceId) });
            if (isPendingRequest(record)) return void toast.success(modelApplyText.submitted());
            setApplying(record);
            toast.success(modelApplyText.queued());
          }}
        />
      )}
      {retyped.length > 0 && (
        <Alert data-testid="retype-reupload">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {translate("host:m_047bdb8ad11a", { v0: retyped.join(", ") })}
            <Button size="xs" variant="outline" asChild>
              <Link href="/admin/upload">{translate("host:m_29137250bff1")}</Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {issues.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            <ul className="list-disc pl-5">
              {issues.map((issue) => (
                <li key={`${issue.path}:${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {internal && (
        <Alert data-testid="internal-table-notice">
          <Layers />
          <AlertTitle>
            {translate("common:datasets.internal.title", { name: ownerName })}
          </AlertTitle>
          <AlertDescription>
            <p>{translate("common:datasets.internal.body")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" asChild>
                <Link href={`/admin/collections/edit?id=${encodeURIComponent(owner ?? "")}`}>
                  <Layers /> {translate("common:datasets.internal.openDataset")}
                </Link>
              </Button>
              {access.isAdmin && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={share.isPending}
                  onClick={() => void shareInternal()}
                >
                  {share.isPending ? <Spinner /> : <Share2 />}{" "}
                  {translate("common:datasets.internal.share")}
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}



      <Tabs value={shownTab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="basic">{translate("host:m_e8df05872569")}</TabsTrigger>
          <TabsTrigger value="structure">{translate("host:m_a644c8148daf")}</TabsTrigger>
          {showData && (
            <TabsTrigger value="data" disabled={isNew}>
              {translate("host:m_fb4d1d8271e5")}
            </TabsTrigger>
          )}
          <TabsTrigger value="versions" disabled={isNew}>
            {translate("host:m_5f76b2bf82dd")}
          </TabsTrigger>
          <TabsTrigger value="references" disabled={isNew}>
            {translate("host:m_218e74351144")}
          </TabsTrigger>
          {canSeeStorage && (
            <TabsTrigger value="storage">{translate("host:m_fdf0b5663390")}</TabsTrigger>
          )}
        </TabsList>

        {(["basic", "structure"] as const).map((section) => (
          <TabsContent key={section} value={section} className="pt-3">
            <Card className={section === "basic" ? "max-w-4xl" : undefined}>
              <CardContent>

                <fieldset
                  disabled={!canEdit || (isNew && saving) || (stashing && !stash.loaded)}
                  className="min-w-0"
                >
                  <DatasetForm
                    spec={draft}
                    section={section}
                    isNew={isNew}
                    canListUsers={access.isAdmin}
                    onChange={(next) => canEdit && setDraft(next)}
                  />
                </fieldset>
              </CardContent>
            </Card>
          </TabsContent>
        ))}

        <TabsContent value="references" className="pt-3">
          <CollectionReferences datasetId={id} />
        </TabsContent>

        <TabsContent value="storage" className="pt-3">
          {canSeeStorage ? (
            <StorageTargetPanel datasetId={id} onShowReferences={() => setTab("references")} />
          ) : (
            <Alert>
              <AlertDescription>
                {translate("common:settings.executionRequiresAdmin")}
              </AlertDescription>
            </Alert>
          )}
        </TabsContent>

        <TabsContent value="data" className="pt-3">
          {!current ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Boxes />
                </EmptyMedia>
                <EmptyTitle>{translate("host:m_2c1f02d8ad8c")}</EmptyTitle>
                <EmptyDescription> {translate("host:m_753b8f8cbd84")} </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : preview.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : preview.isError ? (
            <p className="text-destructive text-xs">{(preview.error as Error).message}</p>
          ) : (
            <Card className="gap-0 py-0">
              <CardContent className="p-0">
                <ScrollArea>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {(preview.data?.columns ?? []).map((c) => (
                          <TableHead key={c.name} className="whitespace-nowrap">
                            {localizedRecordField(c, "name", uiLocale)}
                            <span className="text-muted-foreground ml-1 text-[10px] font-normal">
                              {c.type}
                            </span>
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(preview.data?.sample ?? []).map((row, i) => (
                        <TableRow key={i}>
                          {(preview.data?.columns ?? []).map((c) => (
                            <TableCell key={c.name} className="figure text-xs whitespace-nowrap">
                              {String((row as Record<string, unknown>)[c.name] ?? "—")}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <ScrollBar orientation="horizontal" />
                </ScrollArea>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="versions" className="pt-3">
          <VersionPanel
            datasetId={id}
            datasetName={draft.name}
            canMutate={access.isAdmin && canEdit}
            canDelete={!internal && access.isAdmin && access.can("delete")}
            canBrowse={canPreview}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Gate() {
  const { locale: uiLocale } = useLocale();

  const params = useSearchParams();
  const id = params.get("id");
  const isNew = params.get("new") === "1";
  if (!id && !isNew) {
    return (
      <p className="text-muted-foreground p-6 text-sm">
        {" "}
        {translate("host:m_b749e18cc0bc")}{" "}
        <Link href="/admin/datasets" className="text-primary mx-0.5 underline underline-offset-2">
          {" "}
          {translate("host:m_033d6aa6a91f")}{" "}
        </Link>{" "}
        {translate("host:m_e01c235d5a1b")}{" "}
      </p>
    );
  }

  return (
    <KeepAlive id={tabKeyFor("/admin/datasets/edit", params.toString())}>
      <Workspace
        id={id ?? ""}
        isNew={isNew}
        version={params.get("version")}
        space={params.get("space")}
      />
    </KeepAlive>
  );
}

export default function DatasetWorkspacePage() {
  const { locale: uiLocale } = useLocale();


  return (
    <Suspense fallback={<Skeleton className="h-[70vh] w-full" />}>
      <Gate />
    </Suspense>
  );
}
