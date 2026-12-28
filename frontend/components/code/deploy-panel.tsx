"use client";

import { UserRef, userRefLabel } from "@/components/user-ref";
import { useUserRef } from "@/lib/user-ref";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clock, Lock, Rocket, Settings2, Undo2, X } from "lucide-react";
import { Eye, Plus, RefreshCw, Trash2 } from "@/components/icons/animated";
import { useState } from "react";
import { toast } from "sonner";
import { parse, stringify } from "yaml";

import { Badge } from "@/components/ui/badge";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FailureIssueTree } from "@/components/code/failure-issues";
import { failureText } from "@/lib/failure-text";
import { t as draftText } from "@/lib/draft-text";
import { RowPolicyPicker } from "@/components/code/row-policy-picker";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api, setViewingEnvironment } from "@/lib/api";
import { atLeast, codeApi, type CodeLevel } from "@/lib/code-repo";
import { environmentSaveBody } from "@/lib/code-platform";
import { confirmDialog } from "@/lib/confirm";
import { useDatasetExec } from "@/lib/dataset-exec";
import { useWhoAmI } from "@/lib/hooks";
import { useSpacePeopleSearch, useSpaceResource } from "@/lib/space-hooks";
import { UserPicker } from "@/components/user-picker";
import { useCanBindRowPolicies } from "@/lib/row-policy-hooks";
import type {
  CodeDeploymentDetail,
  CodeDeploymentSummary,
  CodeEnvironmentOut,
} from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.${key}`, params);
const platform = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.platform.deploy.${key}`, params);
const when = (value: string) => new Date(value).toLocaleString();
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const STATUS_TONE: Record<string, string> = {
  succeeded: "bg-emerald-500",
  failed: "bg-destructive",
  running: "bg-amber-500 animate-pulse",
  queued: "bg-muted-foreground",
  pending: "bg-sky-500",
  cancelled: "bg-muted-foreground",
};





export function DeployPanel({
  spaceId,
  spaceName,
  queryKey,
  level,
}: {
  spaceId: string;
  spaceName?: string;
  queryKey: readonly unknown[];
  level: CodeLevel;
}) {
  useLocale();
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const environments = useQuery({
    queryKey: [...queryKey, "environments"],
    queryFn: ({ signal }) =>
      api.get<CodeEnvironmentOut[]>(codeApi(spaceId, "/environments"), signal),

    refetchInterval: (query) => (query.state.data?.some((env) => env.active) ? 3000 : false),
  });
  const refresh = () => void client.invalidateQueries({ queryKey: [...queryKey, "environments"] });
  if (environments.isPending) return <p role="status">{t("loading")}</p>;
  if (environments.error || !environments.data?.length)
    return (
      <p role="alert" className="text-destructive">
        {errorText(environments.error)}
      </p>
    );
  return (
    <div className="space-y-4">
      {environments.data.map((environment) => (
        <EnvironmentSection
          key={environment.id}
          spaceId={spaceId}
          spaceName={spaceName ?? spaceId}
          queryKey={queryKey}
          level={level}
          environment={environment}
          onChanged={refresh}
        />
      ))}
      {level === "admin" && (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus />
          {t("deploy.addEnvironment")}
        </Button>
      )}
      {adding && (
        <AddEnvironmentDialog
          spaceId={spaceId}
          onClose={() => setAdding(false)}
          onAdded={refresh}
        />
      )}
    </div>
  );
}

function EnvironmentSection({
  spaceId,
  spaceName,
  queryKey,
  level,
  environment,
  onChanged,
}: {
  spaceId: string;
  spaceName: string;
  queryKey: readonly unknown[];
  level: CodeLevel;
  environment: CodeEnvironmentOut;
  onChanged: () => void;
}) {
  const client = useQueryClient();
  const [viewing, setViewing] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [scoping, setScoping] = useState(false);
  const [busy, setBusy] = useState(false);

  const canSchedule = useDatasetExec(spaceId)("schedule");

  const canBind = useCanBindRowPolicies(spaceId, level);
  const me = useWhoAmI().data?.actor_id;
  const pendingBy = useUserRef(environment.pending?.created_by);
  const production = environment.name === "production";
  const base = `/environments/${encodeURIComponent(environment.name)}`;
  const approvers = environment.approvers ?? [];

  const roster = useSpaceResource(spaceId, "members", approvers.length > 0);
  const history = useQuery({
    queryKey: [
      ...queryKey,
      "deployments",
      environment.name,
      environment.active?.phase,
      environment.deployment?.id,
    ],
    queryFn: ({ signal }) =>
      api.get<CodeDeploymentSummary[]>(codeApi(spaceId, `${base}/deployments`), signal),
  });

  async function act(run: () => Promise<CodeDeploymentDetail>, done?: string) {
    setBusy(true);
    try {
      const row = await run();

      toast.success(
        t(done ?? (row.status === "pending" ? "deploy.awaitingApproval" : "deploy.queued")),
      );
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
      onChanged();
      void client.invalidateQueries({ queryKey: [...queryKey, "deployments"] });
    }
  }
  const start = (kind: "deploy" | "refresh", commit?: string) =>
    act(() =>
      api.post<CodeDeploymentDetail>(codeApi(spaceId, `${base}/deployments`), {
        kind,
        ...(commit ? { commit } : {}),
      }),
    );
  const decide = (id: string, verdict: "approve" | "reject") =>
    act(
      () =>
        api.post<CodeDeploymentDetail>(
          codeApi(spaceId, `${base}/deployments/${id}/${verdict}`),
          {},
        ),
      verdict === "approve" ? "deploy.approved" : "deploy.rejected",
    );
  async function remove() {
    const ok = await confirmDialog({
      title: t("deploy.deleteEnvironment"),
      description: t("deploy.deleteConfirm", { name: environment.name }),
      confirmLabel: t("deploy.deleteEnvironment"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.delete(codeApi(spaceId, base));
      toast.success(t("deploy.deleted"));
      onChanged();
    } catch (error) {
      toast.error(errorText(error));
    }
  }
  function view() {

    setViewingEnvironment({ id: environment.id, name: environment.name, spaceId, spaceName });
    window.location.assign("/");
  }

  return (
    <section
      aria-label={production ? t("deploy.production") : environment.name}
      className="space-y-2"
    >
      <div className="space-y-2 rounded-md border p-2">
        <div className="flex items-center gap-2">
          <span className="font-medium">
            {production
              ? t("deploy.production")
              : t("deploy.environment", { name: environment.name })}
          </span>
          {environment.auto_deploy && <Badge variant="secondary">{t("deploy.followsMain")}</Badge>}
          {!production && environment.inherit && (
            <Badge variant="outline">{t("deploy.inherits")}</Badge>
          )}
          <span className="ml-auto flex items-center gap-1">
            {!production && environment.deployed_commit && (
              <Button size="xs" variant="ghost" onClick={view}>
                <Eye />
                {t("deploy.view")}
              </Button>
            )}
            {atLeast(level, "edit") && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={translate("host:m_60b28c48720a")}
                onClick={() => setScoping(true)}
              >
                <Lock />
              </Button>
            )}
            {level === "admin" && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("deploy.settings")}
                onClick={() => setEditing(true)}
              >
                <Settings2 />
              </Button>
            )}
            {level !== "admin" && production && canSchedule && atLeast(level, "edit") && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={platform("refreshCron")}
                onClick={() => setScheduling(true)}
              >
                <Clock />
              </Button>
            )}
            {level === "admin" && !production && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("deploy.deleteEnvironment")}
                onClick={() => void remove()}
              >
                <Trash2 />
              </Button>
            )}
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          {environment.deployed_commit
            ? t("deploy.live", { commit: environment.deployed_commit.slice(0, 8) })
            : t("deploy.never")}
        </p>
        {environment.refresh_cron && (
          <p className="text-muted-foreground text-xs">
            {platform("refreshSchedule", { cron: environment.refresh_cron })}
          </p>
        )}
        {environment.active && (
          <p role="status" className="text-xs">
            {t(`deploy.status.${environment.active.status}`)} ·{" "}
            {t(`deploy.phase.${environment.active.phase}`)}
          </p>
        )}
        {environment.pending && (
          <div role="status" className="space-y-1.5 rounded-sm bg-sky-500/10 p-2 text-xs">
            <p>
              {t("deploy.pending", {
                commit: environment.pending.commit.slice(0, 8),
                who: userRefLabel(environment.pending.created_by, pendingBy.data),
                approvers: approvers
                  .map((id) => roster.data?.find((m) => m.user_id === id)?.display_name ?? id)
                  .join("、"),
              })}
            </p>
            <div className="flex gap-2">
              {me && approvers.includes(me) && (
                <Button
                  size="sm"
                  disabled={busy || !!environment.active}
                  onClick={() => void decide(environment.pending!.id, "approve")}
                >
                  <Check />
                  {t("deploy.approve")}
                </Button>
              )}
              {me && (approvers.includes(me) || environment.pending.created_by === me) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void decide(environment.pending!.id, "reject")}
                >
                  <X />
                  {t("deploy.reject")}
                </Button>
              )}
            </div>
          </div>
        )}
        {atLeast(level, "review") && (
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy || !!environment.active}
              onClick={() => void start("deploy")}
            >
              <Rocket />
              {t("deploy.deployMain")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !!environment.active || !environment.deployed_commit}
              onClick={() => void start("refresh")}
            >
              <RefreshCw />
              {t("deploy.refresh")}
            </Button>
          </div>
        )}
      </div>
      <div>
        <p className="text-muted-foreground mb-1 text-xs font-medium">{t("deploy.history")}</p>
        {(history.data ?? []).length === 0 ? (
          <p className="text-muted-foreground text-xs">{t("deploy.empty")}</p>
        ) : (
          <ul className="space-y-1">
            {(history.data ?? []).map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => setViewing(item.id)}
                  className="hover:bg-muted flex w-full items-start gap-2 rounded-sm px-1.5 py-1 text-left"
                >
                  <span
                    aria-label={t(`deploy.status.${item.status}`)}
                    className={cn(
                      "mt-1.5 size-2 shrink-0 rounded-full",
                      STATUS_TONE[item.status] ?? "bg-muted",
                    )}
                  />
                  <span className="min-w-0">
                    <span className="block truncate">
                      {t(`deploy.kind.${item.kind}`)} · <code>{item.commit.slice(0, 8)}</code>
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      <UserRef id={item.created_by} plain /> · {when(item.created_at)}
                    </span>
                    {item.error && (
                      <span className="text-destructive line-clamp-3 block text-xs break-words">
                        {item.error}
                      </span>
                    )}
                    {item.error_hidden && (
                      <span className="text-destructive block text-xs break-words">
                        {draftText.stageFailedHidden()}
                      </span>
                    )}

                    {item.error && (
                      <span
                        className="text-muted-foreground block text-xs underline"
                        data-testid="deploy-view-issues"
                      >
                        {failureText.viewDetails()}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {viewing && (
        <DeploymentLog
          spaceId={spaceId}
          id={viewing}
          onClose={() => setViewing(null)}

          onRollback={
            atLeast(level, "review") && !environment.active
              ? (commit) =>
                  commit !== environment.deployed_commit
                    ? () => {
                        setViewing(null);
                        void start("deploy", commit);
                      }
                    : undefined
              : undefined
          }
        />
      )}
      {scheduling && (
        <RefreshScheduleDialog
          spaceId={spaceId}
          environment={environment}
          onClose={() => setScheduling(false)}
          onSaved={onChanged}
        />
      )}
      {scoping && (
        <RowPolicyScopeDialog
          spaceId={spaceId}
          environment={environment}
          canBind={canBind}
          onClose={() => setScoping(false)}
          onSaved={onChanged}
        />
      )}
      {editing && (
        <EnvironmentDialog
          spaceId={spaceId}
          environment={environment}
          onClose={() => setEditing(false)}
          onSaved={onChanged}
        />
      )}
    </section>
  );
}


function AddEnvironmentDialog({
  spaceId,
  onClose,
  onAdded,
}: {
  spaceId: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState("test");
  const [inherit, setInherit] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    setError("");
    try {
      await api.post(codeApi(spaceId, "/environments"), { name: name.trim(), inherit });
      toast.success(t("deploy.created"));
      onAdded();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("deploy.addEnvironment")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1.5">
            <Label htmlFor="code-environment-name">{t("deploy.environmentName")}</Label>
            <Input
              id="code-environment-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={32}
              spellCheck={false}
              className="font-mono"
            />
            <p className="text-muted-foreground text-xs">{t("deploy.environmentNameHint")}</p>
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="code-environment-inherit">{t("deploy.inherit")}</Label>
            <Switch id="code-environment-inherit" checked={inherit} onCheckedChange={setInherit} />
          </div>
          <p className="text-muted-foreground text-xs">{t("deploy.inheritHint")}</p>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={saving || !name.trim()} onClick={() => void save()}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeploymentLog({
  spaceId,
  id,
  onClose,
  onRollback,
}: {
  spaceId: string;
  id: string;
  onClose: () => void;
  onRollback?: (commit: string) => (() => void) | undefined;
}) {
  const detail = useQuery({
    queryKey: ["code-deployment", spaceId, id],
    queryFn: ({ signal }) =>
      api.get<CodeDeploymentDetail>(codeApi(spaceId, `/deployments/${id}`), signal),
    refetchInterval: (query) =>
      ["queued", "running"].includes(query.state.data?.status ?? "") ? 3000 : false,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("deploy.log")}</DialogTitle>
        </DialogHeader>
        {detail.data?.issues?.length ? (
          <FailureIssueTree issues={detail.data.issues} className="max-h-[30vh]" />
        ) : null}
        {detail.data ? (
          <ol
            className={cn(
              "space-y-1 overflow-auto text-sm",
              detail.data.issues?.length ? "max-h-[35vh]" : "max-h-[60vh]",
            )}
          >
            {detail.data.log.map((item, index) => (
              <li key={index} className="flex gap-2">
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {new Date(item.at).toLocaleTimeString()}
                </span>
                <span className="break-words">{item.message}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p role="status">{t("loading")}</p>
        )}
        {(() => {
          const row = detail.data;
          const rollback =
            row && row.kind === "deploy" && row.status === "succeeded"
              ? onRollback?.(row.commit)
              : undefined;
          return rollback ? (
            <DialogFooter>
              <Button variant="outline" onClick={rollback}>
                <Undo2 />
                {t("deploy.rollback", { commit: row!.commit.slice(0, 8) })}
              </Button>
            </DialogFooter>
          ) : null;
        })()}
      </DialogContent>
    </Dialog>
  );
}



function RefreshScheduleDialog({
  spaceId,
  environment,
  onClose,
  onSaved,
}: {
  spaceId: string;
  environment: CodeEnvironmentOut;
  onClose: () => void;
  onSaved: () => void;
}) {
  useLocale();
  const [cron, setCron] = useState(environment.refresh_cron ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    setError("");
    try {
      await api.put(
        codeApi(spaceId, `/environments/${encodeURIComponent(environment.name)}/refresh-schedule`),
        { refresh_cron: cron.trim() || null, expected_revision: environment.revision },
      );
      toast.success(t("envSettingsSaved"));
      onSaved();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{platform("refreshCron")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5 text-sm">
          <Input
            aria-label={platform("refreshCron")}
            value={cron}
            onChange={(event) => setCron(event.target.value)}
            placeholder={platform("refreshCronPlaceholder")}
            maxLength={100}
            spellCheck={false}
            className="font-mono text-xs"
          />
          <p className="text-muted-foreground text-xs">{translate("host:m_52152d9047b3")}</p>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}






function RowPolicyScopeDialog({
  spaceId,
  environment,
  canBind,
  onClose,
  onSaved,
}: {
  spaceId: string;
  environment: CodeEnvironmentOut;
  canBind: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  useLocale();
  const [rowPolicies, setRowPolicies] = useState(environment.row_policies ?? {});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    setError("");
    try {
      const saved = await api.put<CodeEnvironmentOut>(
        codeApi(spaceId, `/environments/${encodeURIComponent(environment.name)}/row-policies`),
        { row_policies: rowPolicies, expected_revision: environment.revision },
      );
      toast.success(t("envSettingsSaved"));
      if (saved?.row_policy_ineffective?.length) {

        toast.warning(
          translate("host:m_4197e7483d9c", { v0: saved.row_policy_ineffective.join("、") }),
        );
      }
      onSaved();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{translate("host:m_60b28c48720a")}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-1.5 overflow-auto text-sm">
          <p className="text-muted-foreground text-xs">{t("rowPolicy.hint")}</p>
          {!canBind && (
            <p role="status" className="text-xs">
              {translate("host:m_e16db2f8979a")}
            </p>
          )}
          <RowPolicyPicker
            spaceId={spaceId}
            value={rowPolicies}
            readOnly={!canBind}
            production={environment.row_policy_production}
            onChange={setRowPolicies}
          />
          {!!environment.row_policy_ineffective?.length && (
            <p className="text-muted-foreground text-xs" data-testid="row-policy-ineffective">
              {translate("host:m_4197e7483d9c", {
                v0: environment.row_policy_ineffective.join("、"),
              })}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          {canBind && (
            <Button disabled={saving} onClick={() => void save()}>
              {t("save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EnvironmentDialog({
  spaceId,
  environment,
  onClose,
  onSaved,
}: {
  spaceId: string;
  environment: CodeEnvironmentOut;
  onClose: () => void;
  onSaved: () => void;
}) {
  useLocale();
  const [auto, setAuto] = useState(environment.auto_deploy);
  const [cron, setCron] = useState(environment.refresh_cron ?? "");
  const [approvers, setApprovers] = useState<string[]>(environment.approvers ?? []);
  const [approverText, setApproverText] = useState((environment.approvers ?? []).join(", "));


  const peopleSearch = useSpacePeopleSearch(spaceId);
  const canPick = useQuery({
    queryKey: [...peopleSearch.searchKey, "probe"],
    queryFn: ({ signal }) => peopleSearch.search("", signal),
    retry: false,
  });
  const roster = useSpaceResource(spaceId, "members", !canPick.isError);
  const approverIds = canPick.isError
    ? approverText
        .split(/[,，\s]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    : approvers;
  const [separate, setSeparate] = useState(environment.separate_author ?? false);
  const [text, setText] = useState(() =>
    stringify({ connections: environment.connections, uploads: environment.uploads }),
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    let parsed: Record<string, unknown>;
    try {
      parsed = (parse(text) ?? {}) as Record<string, unknown>;
    } catch (cause) {
      setError(errorText(cause));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.put(codeApi(spaceId, `/environments/${encodeURIComponent(environment.name)}`), {
        ...environmentSaveBody(environment, {
          autoDeploy: auto,


          parsed: { ...parsed, row_policies: environment.row_policies ?? {} },
          refreshCron: cron,
        }),
        approvers: approverIds,
        separate_author: separate,
      });
      toast.success(t("envSettingsSaved"));
      onSaved();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("deploy.settings")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="code-auto-deploy">{t("deploy.autoDeploy")}</Label>
            <Switch id="code-auto-deploy" checked={auto} onCheckedChange={setAuto} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="code-refresh-cron">{platform("refreshCron")}</Label>
            <Input
              id="code-refresh-cron"
              value={cron}
              onChange={(event) => setCron(event.target.value)}
              placeholder={platform("refreshCronPlaceholder")}
              maxLength={100}
              spellCheck={false}
              className="font-mono text-xs"
            />
            <p className="text-muted-foreground text-xs">{translate("host:m_52152d9047b3")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="code-approvers">{t("deploy.approvers")}</Label>
            {canPick.isError ? (
              <Input
                id="code-approvers"
                value={approverText}
                onChange={(event) => setApproverText(event.target.value)}
                placeholder="zhang.san, li.si"
                spellCheck={false}
              />
            ) : (
              <UserPicker
                id="code-approvers"
                multiple
                value={approvers}
                onChange={setApprovers}
                search={peopleSearch.search}
                searchKey={peopleSearch.searchKey}
                known={[...(roster.data ?? []), ...(canPick.data ?? [])]}
              />
            )}
            <p className="text-muted-foreground text-xs">{t("deploy.approversHint")}</p>
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="code-separate-author">{t("deploy.separateAuthor")}</Label>
            <Switch
              id="code-separate-author"
              checked={separate}
              disabled={approverIds.length === 0}
              onCheckedChange={setSeparate}
            />
          </div>
          <Label htmlFor="code-environment-yaml">{t("deploy.mappings")}</Label>
          <Textarea
            id="code-environment-yaml"
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={14}
            className="font-mono text-xs"
          />
          <p className="text-muted-foreground text-xs">{t("deploy.mappingsHint")}</p>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
