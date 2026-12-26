"use client";

import { useSpaceCard } from "@/components/space-provider";
import { UserRef } from "@/components/user-ref";
import { useMutation, useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useState } from "react";

import { DeployPanel } from "@/components/code/deploy-panel";
import { ImpactSummary, ResourcesTab } from "@/components/code/resources-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { atLeast, codeApi, statusMark, type CodeLevel } from "@/lib/code-repo";
import type {
  CodeChangeDetail,
  CodeCheck,
  CodeCommitDetail,
  CodeCommitInfo,
  CodeDiffFile,
  CodeFile,
  CodeIssue,
} from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";

const CodeDiff = dynamic(() => import("./code-editor").then((m) => m.CodeDiff), { ssr: false });
const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false });

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.${key}`, params);
const when = (value: string) => new Date(value).toLocaleString();
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function IssueList({
  issues,
  onOpenFile,
}: {
  issues: CodeIssue[];
  onOpenFile: (path: string) => void;
}) {
  return (
    <ul className="space-y-2">
      {issues.map((issue, index) => (
        <li key={index} className="flex gap-2">
          <span
            aria-label={t(`severity.${issue.severity}`)}
            className={cn(
              "mt-1.5 size-2 shrink-0 rounded-full",
              issue.severity === "error" ? "bg-destructive" : "bg-amber-500",
            )}
          />
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onOpenFile(issue.path)}
              className="block max-w-full truncate font-mono text-xs underline-offset-2 hover:underline"
            >
              {issue.path}
            </button>
            <p className="break-words">{issue.message}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

type Viewing =
  | { kind: "diff"; path: string }
  | { kind: "commit"; sha: string }
  | { kind: "file"; sha: string; path: string };


export function ChangePanel({
  spaceId,
  spaceName,
  queryKey,
  change,
  level,
  busy,
  onReview,
  onOpenFile,
}: {
  spaceId: string;
  spaceName?: string;
  queryKey: readonly unknown[];
  change: CodeChangeDetail | null;
  level: CodeLevel;
  busy: boolean;
  onReview: (state: "approved" | "changes_requested", comment: string) => Promise<boolean>;
  onOpenFile: (path: string) => void;
}) {
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [comment, setComment] = useState("");
  const card = useSpaceCard(spaceId);
  const history = useQuery({
    queryKey: [...queryKey, "history", change?.id ?? "main", change?.head],
    queryFn: ({ signal }) =>
      api.get<CodeCommitInfo[]>(codeApi(spaceId, "/history", { change: change?.id }), signal),
  });

  const problems = useQuery({
    queryKey: [
      ...queryKey,
      "check",
      change?.id,
      change?.head,
      change?.pending_files,
      change?.updated_at,
    ],
    enabled: !!change,
    queryFn: ({ signal }) =>
      api.get<CodeCheck>(codeApi(spaceId, `/changes/${change!.id}/check`), signal),
  });
  const issues = problems.data?.issues ?? [];

  const compileKey = `${change?.id}:${change?.head}:${change?.updated_at}`;
  const [compiled, setCompiled] = useState<{ key: string; issues: CodeIssue[] } | null>(null);
  const compile = useMutation({
    mutationFn: () => api.post<CodeCheck>(codeApi(spaceId, `/changes/${change!.id}/check/compile`)),
    onSuccess: (result) => setCompiled({ key: compileKey, issues: result.issues }),
  });
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const canReview = !!change && change.status === "review" && atLeast(level, "review");
  const tab = change ? "changes" : "history";
  return (
    <aside aria-label={t("details")} className="flex h-full min-h-0 flex-col">
      <Tabs key={tab} defaultValue={tab} className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList variant="line" className="w-full shrink-0 justify-start border-b px-2">
          {change && <TabsTrigger value="changes">{t("tabs.changes")}</TabsTrigger>}
          {change && <TabsTrigger value="reviews">{t("tabs.reviews")}</TabsTrigger>}
          {change && (
            <TabsTrigger value="problems">
              {t("tabs.problems")}
              {issues.length > 0 && (
                <Badge variant={errors ? "destructive" : "secondary"} className="ml-1 px-1.5">
                  {issues.length}
                </Badge>
              )}
            </TabsTrigger>
          )}
          <TabsTrigger value="resources">{t("tabs.resources")}</TabsTrigger>
          <TabsTrigger value="history">{t("tabs.history")}</TabsTrigger>
          <TabsTrigger value="deploy">{t("tabs.deploy")}</TabsTrigger>
        </TabsList>
        {change && (
          <TabsContent value="changes" className="min-h-0 flex-1 overflow-auto p-3 text-sm">
            <Mergeability change={change} />
            {change.changes.length === 0 ? (
              <p className="text-muted-foreground mt-3">{t("noChanges")}</p>
            ) : (
              <ul className="mt-3 space-y-0.5">
                {change.changes.map((item) => (
                  <li key={item.path}>
                    <button
                      type="button"
                      onClick={() => setViewing({ kind: "diff", path: item.path })}
                      className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left"
                    >
                      <span className="w-4 font-mono text-xs">{statusMark(item.status)}</span>
                      <span className="min-w-0 flex-1 truncate">{item.path}</span>
                      {item.uncommitted && (
                        <Badge variant="outline" className="shrink-0">
                          {t("uncommitted")}
                        </Badge>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <ImpactSummary spaceId={spaceId} queryKey={queryKey} change={change} />
          </TabsContent>
        )}
        <TabsContent value="resources" className="min-h-0 flex-1 overflow-auto p-3 text-sm">
          <ResourcesTab
            spaceId={spaceId}
            queryKey={queryKey}
            change={change}
            canEdit={
              !!change && ["open", "review"].includes(change.status) && atLeast(level, "edit")
            }
          />
        </TabsContent>
        {change && (
          <TabsContent value="reviews" className="min-h-0 flex-1 overflow-auto p-3 text-sm">
            {canReview && (
              <div className="mb-4 space-y-2">
                <Textarea
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                  placeholder={t("reviewComment")}
                  aria-label={t("reviewComment")}
                  rows={3}
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      if (await onReview("approved", comment)) setComment("");
                    }}
                  >
                    {t("approve")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={async () => {
                      if (await onReview("changes_requested", comment)) setComment("");
                    }}
                  >
                    {t("requestChanges")}
                  </Button>
                </div>
              </div>
            )}
            {change.reviews.length === 0 ? (
              <p className="text-muted-foreground">{t("noReviews")}</p>
            ) : (
              <ul className="space-y-3">
                {[...change.reviews].reverse().map((review, index) => (
                  <li
                    key={index}
                    className={cn("border-l-2 pl-2", !review.current && "opacity-60")}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <UserRef id={review.reviewer_id} className="font-medium" {...card} />
                      <Badge variant={review.state === "approved" ? "secondary" : "destructive"}>
                        {t(`reviewState.${review.state}`)}
                      </Badge>
                      {!review.current && <span className="text-xs">{t("staleReview")}</span>}
                    </div>
                    {review.comment && <p className="mt-1 whitespace-pre-wrap">{review.comment}</p>}
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {when(review.created_at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
        )}
        {change && (
          <TabsContent value="problems" className="min-h-0 flex-1 overflow-auto p-3 text-sm">
            {problems.isPending ? (
              <p role="status">{t("loading")}</p>
            ) : problems.error ? (
              <p role="alert" className="text-destructive">
                {errorText(problems.error)}
              </p>
            ) : issues.length === 0 ? (
              <p className="text-muted-foreground">{t("noProblems")}</p>
            ) : (
              <IssueList issues={issues} onOpenFile={onOpenFile} />
            )}
            <section aria-label={t("compile.title")} className="mt-4 space-y-2 border-t pt-3">
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={compile.isPending}
                  onClick={() => compile.mutate()}
                >
                  {compile.isPending ? t("compile.running") : t("compile.action")}
                </Button>
                <span className="text-muted-foreground text-xs">{t("compile.hint")}</span>
              </div>
              {compile.error ? (
                <p role="alert" className="text-destructive">
                  {errorText(compile.error)}
                </p>
              ) : compiled?.key === compileKey ? (
                compiled.issues.length ? (
                  <IssueList issues={compiled.issues} onOpenFile={onOpenFile} />
                ) : (
                  <p role="status" className="text-muted-foreground">
                    {t("compile.passed")}
                  </p>
                )
              ) : null}
            </section>
          </TabsContent>
        )}
        <TabsContent value="deploy" className="min-h-0 flex-1 overflow-auto p-3 text-sm">
          <DeployPanel spaceId={spaceId} spaceName={spaceName} queryKey={queryKey} level={level} />
        </TabsContent>
        <TabsContent value="history" className="min-h-0 flex-1 overflow-auto p-3 text-sm">
          {history.isPending ? (
            <p role="status">{t("loading")}</p>
          ) : history.error ? (
            <p role="alert" className="text-destructive">
              {errorText(history.error)}
            </p>
          ) : (
            <ul className="space-y-1">
              {(history.data ?? []).map((commit) => (
                <li key={commit.sha}>
                  <button
                    type="button"
                    onClick={() => setViewing({ kind: "commit", sha: commit.sha })}
                    className="hover:bg-muted w-full rounded-sm px-1.5 py-1 text-left"
                  >
                    <span className="block truncate">{commit.message.split("\n")[0]}</span>
                    <span className="text-muted-foreground block truncate text-xs">
                      <code>{commit.sha.slice(0, 8)}</code> · {commit.author.replace(/ <.*>$/, "")}{" "}
                      · {when(commit.time)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
      <Viewer
        spaceId={spaceId}
        queryKey={queryKey}
        change={change}
        viewing={viewing}
        onView={setViewing}
      />
    </aside>
  );
}

function Mergeability({ change }: { change: CodeChangeDetail }) {
  const merge = change.mergeability;
  if (change.status === "merged" || change.status === "closed")
    return <p className="text-muted-foreground">{t(`status.${change.status}`)}</p>;
  return (
    <div
      role="status"
      className={cn(
        "rounded-md border p-2",
        merge.can_merge ? "border-emerald-500/40 bg-emerald-500/5" : "bg-muted/40",
      )}
    >
      <p className="font-medium">{merge.can_merge ? t("mergeable") : t("notMergeable")}</p>
      {change.external_url && (
        <a
          className="text-primary text-xs underline-offset-2 hover:underline"
          href={change.external_url}
          target="_blank"
          rel="noreferrer"
        >
          {t("externalRequest")}
        </a>
      )}
      <p className="text-muted-foreground text-xs">
        {t("approvals", { approvals: merge.approvals, required: merge.required_approvals })}
      </p>
      {merge.reasons.length > 0 && (
        <ul className="mt-1 list-disc pl-4 text-xs">
          {merge.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {merge.owners_missing.length > 0 && (
        <p className="mt-1 text-xs">
          {t("ownersMissing")}: {merge.owners_missing.join("、")}
        </p>
      )}
      {merge.conflicts_with_main.length > 0 && (
        <p className="mt-1 text-xs">
          {t("conflictsWithMain")}: {merge.conflicts_with_main.join("、")}
        </p>
      )}
    </div>
  );
}

function Viewer({
  spaceId,
  queryKey,
  change,
  viewing,
  onView,
}: {
  spaceId: string;
  spaceName?: string;
  queryKey: readonly unknown[];
  change: CodeChangeDetail | null;
  viewing: Viewing | null;
  onView: (next: Viewing | null) => void;
}) {
  const diff = useQuery({
    queryKey: [...queryKey, "diff", change?.id, change?.head, change?.pending_files, viewing],
    enabled: viewing?.kind === "diff" && !!change,
    queryFn: ({ signal }) =>
      api.get<CodeDiffFile>(
        codeApi(spaceId, `/changes/${change!.id}/diff/file`, {
          path: viewing?.kind === "diff" ? viewing.path : "",
        }),
        signal,
      ),
  });
  const commit = useQuery({
    queryKey: [...queryKey, "commit", viewing?.kind === "commit" ? viewing.sha : ""],
    enabled: viewing?.kind === "commit",
    queryFn: ({ signal }) =>
      api.get<CodeCommitDetail>(
        codeApi(spaceId, `/commits/${viewing?.kind === "commit" ? viewing.sha : ""}`),
        signal,
      ),
  });
  const file = useQuery({
    queryKey: [...queryKey, "file-at", viewing],
    enabled: viewing?.kind === "file",
    queryFn: ({ signal }) =>
      api.get<CodeFile>(
        codeApi(spaceId, "/file", {
          path: viewing?.kind === "file" ? viewing.path : "",
          commit: viewing?.kind === "file" ? viewing.sha : "",
        }),
        signal,
      ),
  });
  const title =
    viewing?.kind === "commit"
      ? (commit.data?.message.split("\n")[0] ?? t("commitDetail"))
      : (viewing?.path ?? "");
  const pending = diff.isFetching || commit.isFetching || file.isFetching;
  const error = diff.error || commit.error || file.error;
  return (
    <Dialog open={!!viewing} onOpenChange={(open) => !open && onView(null)}>
      <DialogContent className="flex h-[80vh] max-w-5xl flex-col sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{title}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
          {pending ? (
            <p role="status" className="p-3 text-sm">
              {t("loading")}
            </p>
          ) : error ? (
            <p role="alert" className="text-destructive p-3 text-sm">
              {errorText(error)}
            </p>
          ) : viewing?.kind === "diff" && diff.data ? (
            <CodeDiff
              path={diff.data.path}
              original={diff.data.original ?? ""}
              modified={diff.data.modified ?? ""}
              label={t("diffOf", { path: diff.data.path })}
            />
          ) : viewing?.kind === "file" && file.data ? (
            <CodeEditor
              path={file.data.path}
              value={file.data.content}
              label={file.data.path}
              readOnly
            />
          ) : viewing?.kind === "commit" && commit.data ? (
            <div className="h-full overflow-auto p-3 text-sm">
              <p className="text-muted-foreground mb-2 text-xs">
                <code>{commit.data.sha}</code> · {commit.data.author} · {when(commit.data.time)}
              </p>
              {commit.data.message.includes("\n") && (
                <p className="mb-3 whitespace-pre-wrap">{commit.data.message}</p>
              )}
              <ul className="space-y-0.5">
                {commit.data.changes.map((item) => (
                  <li key={item.path}>
                    <button
                      type="button"
                      disabled={item.status === "deleted"}
                      onClick={() =>
                        onView({ kind: "file", sha: commit.data!.sha, path: item.path })
                      }
                      className="hover:bg-muted flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left disabled:opacity-60"
                    >
                      <span className="w-4 font-mono text-xs">{statusMark(item.status)}</span>
                      <span className="truncate">{item.path}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
