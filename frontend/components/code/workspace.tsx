"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FileCode2,
  FilePlus2,
  GitBranch,
  GitMerge,
  GitPullRequestArrow,
  Search,
  Settings2,
  X,
} from "lucide-react";
import { Download, RefreshCw } from "@/components/icons/animated";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ChangePanel } from "@/components/code/change-panel";
import { FileEditor } from "@/components/code/file-editor";
import { CodeFileTree } from "@/components/code/file-tree";
import { RemoteSettings } from "@/components/code/remote-settings";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { useAssistantContext } from "@/lib/assistant/context-registry";
import { InboxButton } from "@/components/inbox-button";
import { PageTabs } from "@/components/page-tabs";
import { useSpace } from "@/components/space-provider";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api, download } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import { t as draftText } from "@/lib/draft-text";
import { fileSyncAction } from "@/lib/open-file-sync";
import { fileFromParams } from "@/lib/code-open-file";
import { fv } from "@/lib/file-view-text";
import { repoFileId } from "@/lib/studio/tabs";
import { addSnippetToChat, snippetItem } from "@/lib/assistant/snippet";
import { atLeast, buildCodeTree, codeApi } from "@/lib/code-repo";
import { formatBytes } from "@/lib/format";
import type {
  CodeChangeDetail,
  CodeChangeSummary,
  CodeFile,
  CodeProtection,
  CodeQuotaUsage,
  CodeRepoSummary,
  CodeSearch,
  CodeTree,
  SpaceSummary,
} from "@/lib/contracts.gen";
import { useSpaceIdentity } from "@/lib/space-hooks";
import { readTabState, useTabState, writeTabState } from "@/lib/tab-state";
import { cn } from "@/lib/utils";


const workbenchHref = (space: string, path: string, read: string) => {
  const key = `repofile:${repoFileId({ space, path, read })}`;
  return `/?open=${encodeURIComponent(key)}&tab=${encodeURIComponent(key)}`;
};

const PAGE = "/code";
const MAIN = "main";
const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.${key}`, params);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

type OpenFile = {
  key: string;
  ref: string;
  path: string;

  blob: string | null;
  base: string;
  text: string;
  loading: boolean;
  saving: boolean;
  error: string;

  stale?: boolean;
};
type WorkspaceState = { files: OpenFile[]; active: Record<string, string> };
type Prompt = { kind: "change" | "file" | "commit"; value: string };
type Confirm =
  | { kind: "close"; file: OpenFile }
  | { kind: "reload"; file: OpenFile }
  | { kind: "delete"; path: string; blob: string }
  | { kind: "abort" };

const dirty = (file: OpenFile) => file.text !== file.base;

export function CodeWorkspace() {
  useLocale();
  const { current, isLoading } = useSpace();
  const { tenant, actor } = useSpaceIdentity();
  return (
    <section
      aria-label={t("title")}
      className="bg-background flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-2">
        <SidebarTrigger className="size-8" />
        <PageTabs />
        <AssistantDockButton />
        <InboxButton />
      </header>
      {isLoading || !actor ? (
        <p role="status" className="p-4 text-sm">
          {t("loading")}
        </p>
      ) : current ? (
        <RepoWorkspace
          key={`${tenant}:${actor}:${current.id}`}
          space={current}
          identity={`${tenant}:${actor}`}
        />
      ) : (
        <p className="p-4 text-sm">{t("noSpace")}</p>
      )}
    </section>
  );
}

function RepoWorkspace({ space, identity }: { space: SpaceSummary; identity: string }) {
  const mobile = useIsMobile();
  const router = useRouter();
  const params = useSearchParams();
  const client = useQueryClient();
  const ref = params.get("change") || MAIN;
  const queryKey = useMemo(() => ["code", identity, space.id] as const, [identity, space.id]);
  const cacheKey = `code.workspace.${identity}.${space.id}`;
  const [state, setState] = useTabState<WorkspaceState>(PAGE, cacheKey, () => ({
    files: [],
    active: {},
  }));
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const repo = useQuery({
    queryKey: [...queryKey, "repo"],
    queryFn: ({ signal }) => api.get<CodeRepoSummary>(codeApi(space.id), signal),
  });
  const changes = useQuery({
    queryKey: [...queryKey, "changes"],
    enabled: repo.isSuccess,
    queryFn: ({ signal }) => api.get<CodeChangeSummary[]>(codeApi(space.id, "/changes"), signal),
  });
  const change = useQuery({
    queryKey: [...queryKey, "change", ref],
    enabled: repo.isSuccess && ref !== MAIN,
    queryFn: ({ signal }) =>
      api.get<CodeChangeDetail>(codeApi(space.id, `/changes/${ref}`), signal),
  });
  const tree = useQuery({
    queryKey: [...queryKey, "tree", ref],
    enabled: repo.isSuccess,
    queryFn: ({ signal }) =>
      api.get<CodeTree>(codeApi(space.id, "/tree", { change: ref === MAIN ? null : ref }), signal),
  });

  const level = repo.data?.level ?? "none";

  async function cleanup() {
    const days = 30;
    const ok = await confirmDialog({
      title: draftText.cleanupTitle(),
      description: draftText.cleanupBody(days),
      confirmLabel: draftText.cleanupConfirm(),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = await api.post<{ closed: number }>(codeApi(space.id, "/changes/cleanup"), {
        days,
      });
      toast.success(draftText.cleanupDone(result.closed));
      await client.invalidateQueries({ queryKey });
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  const detail = ref === MAIN ? null : (change.data ?? null);

  useAssistantContext(detail ? { kind: "change", id: detail.id, label: detail.title } : null);
  const editable = !!detail && ["open", "review"].includes(detail.status) && atLeast(level, "edit");
  const openFiles = state.files.filter((file) => file.ref === ref);

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearching(query.trim().length >= 2 ? query.trim() : ""), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const active =
    openFiles.find((file) => file.key === state.active[ref])?.key ?? openFiles[0]?.key ?? "";
  const activeFile = openFiles.find((file) => file.key === active);
  const nodes = useMemo(() => buildCodeTree(tree.data?.files ?? []), [tree.data]);

  const refresh = useCallback(() => client.invalidateQueries({ queryKey }), [client, queryKey]);
  const update = useCallback(
    (key: string, patch: Partial<OpenFile> | ((file: OpenFile) => Partial<OpenFile>)) =>
      setState((current) => ({
        ...current,
        files: current.files.map((file) =>
          file.key === key
            ? { ...file, ...(typeof patch === "function" ? patch(file) : patch) }
            : file,
        ),
      })),
    [setState],
  );
  const latest = useCallback(
    (key: string) =>
      (readTabState(PAGE, cacheKey) as WorkspaceState | undefined)?.files.find(
        (file) => file.key === key,
      ),
    [cacheKey],
  );
  useEffect(() => {
    writeTabState(
      PAGE,
      "page.unsaved",
      state.files.some((file) => dirty(file) || file.saving),
    );
  }, [state.files]);



  useEffect(() => {
    if (!tree.data?.files) return;
    const blobs = new Map(tree.data.files.map((entry) => [entry.path, entry.blob ?? undefined]));
    for (const file of state.files.filter((f) => f.ref === ref)) {
      const action = fileSyncAction(file, blobs.get(file.path));
      if (action === "reload") void load(file.key, file.path, file.ref);
      else if (action === "stale" && !file.stale) update(file.key, { stale: true });
      else if (action === "keep" && file.stale && blobs.get(file.path) === file.blob)
        update(file.key, { stale: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree.data]);

  function selectRef(next: string) {
    router.replace(next === MAIN ? PAGE : `${PAGE}?change=${encodeURIComponent(next)}`);
  }

  async function load(key: string, path: string, fileRef: string) {
    update(key, { loading: true, error: "" });
    try {
      const file = await api.get<CodeFile>(
        codeApi(space.id, "/file", { path, change: fileRef === MAIN ? null : fileRef }),
      );
      update(key, {
        blob: file.blob,
        base: file.content,
        text: file.content,
        error: "",
        stale: false,
      });
    } catch (error) {
      update(key, { error: errorText(error) });
    } finally {
      update(key, { loading: false });
    }
  }


  const [jumpTo, setJumpTo] = useState<{ key: string; line: number } | null>(null);
  function open(path: string, line?: number) {
    const key = `${ref}::${path}`;
    setJumpTo(line ? { key, line } : null);
    if (!state.files.some((file) => file.key === key)) {
      setState((current) => ({
        ...current,
        files: [
          ...current.files,
          {
            key,
            ref,
            path,
            blob: null,
            base: "",
            text: "",
            loading: true,
            saving: false,
            error: "",
          },
        ],
      }));
      void load(key, path, ref);
    }
    setState((current) => ({ ...current, active: { ...current.active, [ref]: key } }));
  }


  const wantedFile = useRef(false);
  useEffect(() => {
    if (wantedFile.current || !tree.data?.files) return;
    wantedFile.current = true;
    const target = fileFromParams(
      new URLSearchParams(params.toString()),
      tree.data.files.map((f) => f.path),
      window.location.hash,
    );
    if (target && "open" in target) open(target.open, target.line);
    else if (target) setPrompt({ kind: "file", value: target.create });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree.data]);

  function closeFile(key: string) {
    setState((current) => ({
      ...current,
      files: current.files.filter((file) => file.key !== key),
    }));
  }

  async function save(key: string) {
    const file = latest(key);
    if (!file || !editable || file.saving || file.loading || !dirty(file)) return;
    const sent = file.text;
    update(key, { saving: true, error: "" });
    try {
      const saved = await api.put<CodeFile>(codeApi(space.id, `/changes/${ref}/files`), {
        path: file.path,
        content: sent,
        expected_blob: file.blob,
      });

      update(key, (previous) => ({
        blob: saved.blob,
        base: saved.content,
        text: previous.text === sent ? saved.content : previous.text,
      }));
      void refresh();
    } catch (error) {
      update(key, { error: errorText(error) });
    } finally {
      update(key, { saving: false });
    }
  }

  async function run<T>(action: () => Promise<T>, done?: string): Promise<T | undefined> {
    setBusy(true);
    try {
      const result = await action();
      if (done) toast.success(done);
      return result;
    } catch (error) {
      toast.error(errorText(error));
      return undefined;
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  async function submitPrompt() {
    if (!prompt) return;
    const value = prompt.value.trim();
    if (prompt.kind === "change") {
      if (!value) return;
      const created = await run(() =>
        api.post<CodeChangeDetail>(codeApi(space.id, "/changes"), { title: value }),
      );
      if (created) {
        setPrompt(null);
        selectRef(created.id);
      }
    } else if (prompt.kind === "file") {
      if (!value) return;
      const created = await run(() =>
        api.put<CodeFile>(codeApi(space.id, `/changes/${ref}/files`), {
          path: value,
          content: "",
          expected_blob: null,
        }),
      );
      if (created) {
        setPrompt(null);
        open(created.path);
      }
    } else {
      const unsaved = openFiles.filter(dirty);
      if (unsaved.length) {
        toast.error(t("saveBeforeCommit", { count: unsaved.length }));
        return;
      }
      const done = await run(
        () =>
          api.post<CodeChangeDetail>(codeApi(space.id, `/changes/${ref}/commit`), {
            message: value,
          }),
        t("committed"),
      );
      if (done) setPrompt(null);
    }
  }

  async function changeAction(
    action: "submit" | "update" | "abort-update" | "merge" | "close" | "reopen",
  ) {
    if (["submit", "update", "merge"].includes(action) && openFiles.some(dirty)) {
      toast.error(t("saveBeforeCommit", { count: openFiles.filter(dirty).length }));
      return;
    }
    const result = await run(
      () => api.post<CodeChangeDetail>(codeApi(space.id, `/changes/${ref}/${action}`)),
      t(`done.${action}`),
    );
    if (result && (action === "update" || action === "abort-update")) {

      for (const file of openFiles) if (!dirty(file)) void load(file.key, file.path, ref);
    }
  }

  async function review(stateName: "approved" | "changes_requested", comment: string) {
    const result = await run(
      () =>
        api.post<CodeChangeDetail>(codeApi(space.id, `/changes/${ref}/reviews`), {
          state: stateName,
          comment,
        }),
      t(`reviewState.${stateName}`),
    );
    return !!result;
  }

  async function confirmAction() {
    if (!confirm) return;
    if (confirm.kind === "close") closeFile(confirm.file.key);
    else if (confirm.kind === "reload")
      void load(confirm.file.key, confirm.file.path, confirm.file.ref);
    else if (confirm.kind === "delete") {
      const done = await run(async () => {
        await api.delete(
          codeApi(space.id, `/changes/${ref}/files`, {
            path: confirm.path,
            expected_blob: confirm.blob,
          }),
        );
        return true;
      }, t("deleted"));
      if (done) closeFile(`${ref}::${confirm.path}`);
    } else await changeAction("abort-update");
    setConfirm(null);
  }

  if (repo.isPending)
    return (
      <p role="status" className="p-4 text-sm">
        {t("loading")}
      </p>
    );
  if (repo.error)
    return (
      <p role="alert" className="text-destructive p-4 text-sm">
        {errorText(repo.error)}
      </p>
    );

  const choices = (changes.data ?? []).filter(
    (item) => item.status === "open" || item.status === "review" || item.id === ref,
  );
  const readOnlyReason =
    ref === MAIN
      ? t("readOnlyMain")
      : !atLeast(level, "edit")
        ? t("readOnlyLevel")
        : detail && !editable
          ? t("readOnlyClosed")
          : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p
        role="note"
        data-testid="code-advanced-note"
        className="text-muted-foreground border-b px-3 py-1.5 text-xs"
      >
        {draftText.advancedNote()}
      </p>
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <GitBranch aria-hidden="true" className="text-muted-foreground size-4" />
        <Select value={ref} onValueChange={selectRef}>
          <SelectTrigger size="sm" className="w-64" aria-label={t("selectRef")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={MAIN}>{t("main")}</SelectItem>
            {choices.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.title} · {t(`status.${item.status}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {atLeast(level, "edit") && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setPrompt({ kind: "change", value: "" })}
          >
            <GitPullRequestArrow />
            {t("newChange")}
          </Button>
        )}
        {atLeast(level, "review") && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void cleanup()}>
            {draftText.cleanupChanges()}
          </Button>
        )}
        <Badge variant="outline">{t(`level.${level}`)}</Badge>
        {repo.data?.protected && <Badge variant="secondary">{t("protectedMain")}</Badge>}
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("reload")}
            onClick={() => void refresh()}
          >
            <RefreshCw className={cn(tree.isFetching && "animate-spin")} />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={t("export")}>
                <Download />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(["bundle", "zip"] as const).map((format) => (
                <DropdownMenuItem
                  key={format}
                  onSelect={() =>
                    void download(
                      codeApi(space.id, "/export", { format, branch: MAIN }),
                      format === "zip" ? "main.zip" : "repo.bundle",
                    ).catch((error) => toast.error(errorText(error)))
                  }
                >
                  {t(format === "zip" ? "exportZip" : "exportBundle")}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {level === "admin" && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("settings")}
              onClick={() => setSettingsOpen(true)}
            >
              <Settings2 />
            </Button>
          )}
        </div>
      </div>
      {detail && (
        <div className="bg-muted/30 flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-sm">
          <span className="font-medium">{detail.title}</span>
          <Badge variant="outline">{t(`status.${detail.status}`)}</Badge>
          {detail.pending_files > 0 && (
            <span className="text-muted-foreground text-xs">
              {t("pending", { count: detail.pending_files })}
            </span>
          )}
          {detail.updating && (
            <Badge variant="destructive">
              {t("conflicts", { count: detail.conflicts.length })}
            </Badge>
          )}
          <div className="ml-auto flex flex-wrap gap-1.5">
            {editable && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || (detail.pending_files === 0 && !detail.updating)}
                  onClick={() => setPrompt({ kind: "commit", value: "" })}
                >
                  {t("commit")}
                </Button>
                {detail.status === "open" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void changeAction("submit")}
                  >
                    {t("submit")}
                  </Button>
                )}
                {detail.updating ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirm({ kind: "abort" })}
                  >
                    {t("abortUpdate")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void changeAction("update")}
                  >
                    {t("update")}
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={busy || !detail.mergeability.can_merge}
                  title={detail.mergeability.reasons.join("；")}
                  onClick={() => void changeAction("merge")}
                >
                  <GitMerge />
                  {t("merge")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void changeAction("close")}
                >
                  {t("close")}
                </Button>
              </>
            )}
            {detail.status === "closed" && atLeast(level, "edit") && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void changeAction("reopen")}
              >
                {t("reopen")}
              </Button>
            )}
          </div>
        </div>
      )}
      <ResizablePanelGroup
        orientation={mobile ? "vertical" : "horizontal"}
        className="min-h-0 flex-1"
      >
        <ResizablePanel
          defaultSize={240}
          minSize={mobile ? 180 : 160}
          maxSize={mobile ? "50%" : 420}
        >
          <div className="bg-muted/20 flex h-full min-h-0 flex-col">
            <div className="flex items-center justify-between px-3 pt-2 pb-1">
              <span className="text-muted-foreground text-xs font-medium">{t("files")}</span>
              {editable && (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t("newFile")}
                  onClick={() => setPrompt({ kind: "file", value: "" })}
                >
                  <FilePlus2 />
                </Button>
              )}
            </div>
            <div className="relative px-2 pb-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2" />
              <Input
                aria-label={t("search.placeholder")}
                placeholder={t("search.placeholder")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-7 pl-7 text-xs"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-1 pb-3">
              {tree.isPending ? (
                <p role="status" className="p-2 text-sm">
                  {t("loading")}
                </p>
              ) : tree.error ? (
                <p role="alert" className="text-destructive p-2 text-xs">
                  {errorText(tree.error)}
                </p>
              ) : searching ? (
                <SearchResults
                  spaceId={space.id}
                  change={ref === MAIN ? null : ref}
                  query={searching}
                  onOpen={(path) => {
                    if (tree.data?.files?.some((file) => file.path === path && file.blob))
                      open(path);
                  }}
                />
              ) : (
                <CodeFileTree
                  nodes={nodes}
                  active={activeFile?.path ?? ""}
                  onOpen={open}
                  onDelete={
                    editable
                      ? (path, blob) => setConfirm({ kind: "delete", path, blob })
                      : undefined
                  }
                />
              )}
            </div>
          </div>
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel minSize={mobile ? 200 : 320}>
          {openFiles.length === 0 ? (
            <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-sm">
              <FileCode2 className="size-8" />
              <p>{t("emptyEditor")}</p>
              {readOnlyReason && <p className="text-xs">{readOnlyReason}</p>}
            </div>
          ) : (
            <div className="flex h-full min-h-0 flex-col">
              <div
                role="tablist"
                aria-label={t("openFiles")}
                className="flex shrink-0 overflow-x-auto border-b"
              >
                {openFiles.map((file) => (
                  <div
                    key={file.key}
                    className={cn(
                      "flex items-center border-r text-sm",
                      file.key === active ? "bg-background" : "bg-muted/40 text-muted-foreground",
                    )}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={file.key === active}
                      title={file.path}
                      onClick={() =>
                        setState((current) => ({
                          ...current,
                          active: { ...current.active, [ref]: file.key },
                        }))
                      }
                      className="max-w-56 truncate py-1.5 pr-1 pl-3"
                    >
                      {file.path.split("/").pop()}
                      {dirty(file) && <span aria-label={t("unsaved")}> ●</span>}
                    </button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("closeFile", { path: file.path })}
                      onClick={() =>
                        dirty(file) ? setConfirm({ kind: "close", file }) : closeFile(file.key)
                      }
                    >
                      <X />
                    </Button>
                  </div>
                ))}
              </div>
              {activeFile && (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex items-center gap-2 border-b px-3 py-1 text-xs">
                    <span className="text-muted-foreground min-w-0 flex-1 truncate">
                      {activeFile.path}
                    </span>
                    {readOnlyReason && (
                      <span className="text-muted-foreground">{readOnlyReason}</span>
                    )}
                    {activeFile.error && (
                      <span role="alert" className="text-destructive truncate">
                        {activeFile.error}
                      </span>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={activeFile.saving}
                      onClick={() =>
                        dirty(activeFile)
                          ? setConfirm({ kind: "reload", file: activeFile })
                          : void load(activeFile.key, activeFile.path, activeFile.ref)
                      }
                    >
                      {t("reloadFile")}
                    </Button>
                    {editable && (
                      <Button
                        size="sm"
                        disabled={!dirty(activeFile) || activeFile.saving}
                        onClick={() => void save(activeFile.key)}
                      >
                        {activeFile.saving ? t("saving") : t("save")}
                      </Button>
                    )}
                  </div>
                  {activeFile.stale ? (
                    <Alert className="rounded-none" data-slot="file-stale">
                      <AlertDescription className="flex flex-wrap items-center gap-2">
                        <span>{draftText.externalChanged()}</span>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={activeFile.saving}
                          onClick={() => setConfirm({ kind: "reload", file: activeFile })}
                        >
                          {draftText.reloadLatest()}
                        </Button>
                        <span className="text-muted-foreground text-xs">
                          {draftText.reloadLatestHint()}
                        </span>
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  <div className="min-h-0 flex-1 overflow-hidden">
                    {activeFile.loading ? (
                      <p role="status" className="p-3 text-sm">
                        {t("loading")}
                      </p>
                    ) : (
                      <FileEditor
                        key={activeFile.key}
                        spaceId={space.id}
                        changeId={activeFile.ref === MAIN ? null : activeFile.ref}
                        path={activeFile.path}
                        text={activeFile.text}
                        saved={activeFile.base}
                        readOnly={!editable || activeFile.saving}
                        onChange={(text) => update(activeFile.key, { text })}
                        onSave={() => void save(activeFile.key)}
                        line={jumpTo?.key === activeFile.key ? jumpTo.line : null}
                        onAddToChat={(sel) =>
                          addSnippetToChat(
                            snippetItem(
                              {
                                source: "repo",
                                path: activeFile.path,
                                read: activeFile.ref === MAIN ? "live" : `change:${activeFile.ref}`,
                              },
                              sel.lines,
                              sel.text,
                            ),
                          )
                        }
                        workbenchHref={workbenchHref(
                          space.id,
                          activeFile.path,
                          activeFile.ref === MAIN ? "live" : `change:${activeFile.ref}`,
                        )}
                        onOpenPath={(path, line) => {
                          if (tree.data?.files?.some((file) => file.path === path))
                            open(path, line);
                          else toast.error(fv.repoFileMissing(path));
                        }}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </ResizablePanel>
        {!mobile && (
          <>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize={320} minSize={240} maxSize={560}>
              <ChangePanel
                spaceId={space.id}
                spaceName={space.name}
                queryKey={queryKey}
                change={detail}
                level={level}
                busy={busy}
                onReview={review}
                onOpenFile={(path) => {
                  if (tree.data?.files?.some((file) => file.path === path && file.blob)) open(path);
                }}
              />
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>

      <Dialog open={!!prompt} onOpenChange={(value) => !value && setPrompt(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{prompt ? t(`prompt.${prompt.kind}.title`) : ""}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitPrompt();
            }}
          >
            <Label htmlFor="code-prompt">{prompt ? t(`prompt.${prompt.kind}.label`) : ""}</Label>
            {prompt?.kind === "commit" ? (
              <Textarea
                id="code-prompt"
                value={prompt.value}
                placeholder={t("prompt.commit.placeholder")}
                onChange={(event) => setPrompt({ ...prompt, value: event.target.value })}
              />
            ) : (
              <Input
                id="code-prompt"
                autoFocus
                value={prompt?.value ?? ""}
                placeholder={prompt ? t(`prompt.${prompt.kind}.placeholder`) : ""}
                onChange={(event) => prompt && setPrompt({ ...prompt, value: event.target.value })}
              />
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPrompt(null)}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={busy}>
                {t("confirm")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirm} onOpenChange={(value) => !value && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm ? t(`confirmDialog.${confirm.kind}.title`) : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm
                ? t(`confirmDialog.${confirm.kind}.description`, {
                    path:
                      "file" in confirm ? confirm.file.path : "path" in confirm ? confirm.path : "",
                  })
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmAction()}>
              {t("confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {repo.data && settingsOpen && (
        <SettingsDialog
          spaceId={space.id}
          repoId={repo.data.id}
          protection={repo.data.protection}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => void refresh()}
        />
      )}
    </div>
  );
}


function SearchResults({
  spaceId,
  change,
  query,
  onOpen,
}: {
  spaceId: string;
  change: string | null;
  query: string;
  onOpen: (path: string) => void;
}) {
  const result = useQuery({
    queryKey: ["code-search", spaceId, change, query],
    queryFn: ({ signal }) =>
      api.get<CodeSearch>(codeApi(spaceId, "/search", { q: query, change }), signal),
  });
  if (result.isPending)
    return (
      <p role="status" className="p-2 text-xs">
        {t("loading")}
      </p>
    );
  if (result.error)
    return (
      <p role="alert" className="text-destructive p-2 text-xs">
        {errorText(result.error)}
      </p>
    );
  const groups = new Map<string, CodeSearch["matches"]>();
  for (const match of result.data.matches)
    groups.set(match.path, [...(groups.get(match.path) ?? []), match]);
  if (!groups.size) return <p className="text-muted-foreground p-2 text-xs">{t("search.none")}</p>;
  return (
    <ul aria-label={t("search.results")} className="space-y-1 p-1 text-xs">
      {[...groups].map(([path, matches]) => (
        <li key={path}>
          <button
            type="button"
            onClick={() => onOpen(path)}
            className="hover:bg-muted block w-full truncate rounded-sm px-1 py-0.5 text-left font-mono"
          >
            {path}
          </button>
          {matches
            .filter((match) => match.line > 0)
            .map((match) => (
              <button
                type="button"
                key={match.line}
                onClick={() => onOpen(path)}
                className="hover:bg-muted text-muted-foreground block w-full truncate rounded-sm py-0.5 pr-1 pl-4 text-left"
              >
                <span className="tabular-nums">{match.line}</span>: {match.text}
              </button>
            ))}
        </li>
      ))}
      {result.data.truncated && (
        <li className="text-muted-foreground px-1">{t("search.truncated")}</li>
      )}
    </ul>
  );
}


function QuotaUsage({ spaceId }: { spaceId: string }) {
  const usage = useQuery({
    queryKey: ["code-usage", spaceId],
    queryFn: ({ signal }) => api.get<CodeQuotaUsage>(codeApi(spaceId, "/usage"), signal),
  });
  if (!usage.data) return null;
  const rows = [
    ["files", usage.data.files, usage.data.max_files, String],
    ["bytes", usage.data.bytes, usage.data.max_bytes, formatBytes],
    ["changes", usage.data.open_changes, usage.data.max_open_changes, String],
  ] as const;
  return (
    <section aria-label={t("usage.title")} className="space-y-1.5 border-t pt-3 text-sm">
      <p className="font-medium">{t("usage.title")}</p>
      {rows.map(([key, used, limit, format]) => (
        <div key={key} className="space-y-0.5">
          <div className="flex justify-between gap-2 text-xs">
            <span>{t(`usage.${key}`)}</span>
            <span className="tabular-nums">
              {format(used)} / {format(limit)}
            </span>
          </div>
          <div className="bg-muted h-1.5 overflow-hidden rounded-full">
            <div
              className={cn("h-full", used >= limit ? "bg-destructive" : "bg-primary")}
              style={{ width: `${Math.min(100, (used / Math.max(limit, 1)) * 100)}%` }}
            />
          </div>
        </div>
      ))}
      <p className="text-muted-foreground text-xs">{t("usage.hint")}</p>
    </section>
  );
}

function SettingsDialog({
  spaceId,
  repoId,
  protection,
  onClose,
  onSaved,
}: {
  spaceId: string;
  repoId: string;
  protection: CodeProtection;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Required<CodeProtection>>({
    required_approvals: protection.required_approvals ?? 1,
    require_code_owner_review: protection.require_code_owner_review ?? true,
    allow_self_approval: protection.allow_self_approval ?? false,
    always_confirm_reports: protection.always_confirm_reports ?? false,
  });
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open onOpenChange={(value) => !value && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("settings")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="space-y-1.5">
            <Label htmlFor="code-approvals">{t("requiredApprovals")}</Label>
            <Input
              id="code-approvals"
              type="number"
              min={0}
              max={10}
              value={draft.required_approvals}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  required_approvals: Math.max(0, Math.min(10, Number(event.target.value) || 0)),
                })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="code-owners">{t("requireCodeOwners")}</Label>
            <Switch
              id="code-owners"
              checked={draft.require_code_owner_review}
              onCheckedChange={(value) => setDraft({ ...draft, require_code_owner_review: value })}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="code-self">{t("allowSelfApproval")}</Label>
            <Switch
              id="code-self"
              checked={draft.allow_self_approval}
              onCheckedChange={(value) => setDraft({ ...draft, allow_self_approval: value })}
            />
          </div>
          <p className="text-muted-foreground text-xs">{t("settingsHint")}</p>

          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="code-confirm-reports">{translate("host:m_fcd448b14ab8")}</Label>
            <Switch
              id="code-confirm-reports"
              checked={draft.always_confirm_reports}
              onCheckedChange={(value) => setDraft({ ...draft, always_confirm_reports: value })}
            />
          </div>
          <p className="text-muted-foreground text-xs">{translate("host:m_027aed3c35a1")}</p>
        </div>
        <RemoteSettings spaceId={spaceId} repoId={repoId} />
        <QuotaUsage spaceId={spaceId} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await api.put(codeApi(spaceId, "/settings"), draft);
                toast.success(t("settingsSaved"));
                onSaved();
                onClose();
              } catch (error) {
                toast.error(errorText(error));
              } finally {
                setSaving(false);
              }
            }}
          >
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
