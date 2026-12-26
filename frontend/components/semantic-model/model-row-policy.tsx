"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { ModelRow } from "@/components/code/row-policy-picker";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Locale } from "@/i18n/config";
import { useLocale } from "@/i18n/provider";
import { localizedText } from "@/i18n/localized";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { codeApi } from "@/lib/code-repo";
import type {
  CodeDeploymentDetail,
  CodeEnvironmentOut,
  CodeRepoSummary,
  CodeRowPolicySaved,
  RowPolicyChoice,
  SemanticModelDraft,
} from "@/lib/contracts.gen";
import {
  choiceReady,
  deploymentFinished,
  outcomeOf,
  summarizeChoice,
  withChoice,
  type ScopeOutcome,
} from "@/lib/row-policy";
import { uncoveredViews } from "@/lib/data-access";
import { useCanBindRowPolicies, useDataAccessGroups, useRowPolicies } from "@/lib/row-policy-hooks";
import { settingsHref } from "@/lib/settings-route";
import { docUrl } from "@/lib/docs";
import type { DataPermissionTab } from "@/lib/data-permissions";
import { useSingleFlight } from "@/lib/single-flight";
import { useSpaceIdentity } from "@/lib/space-hooks";

const repoText = (key: string) => translate(`common:codeRepo.${key}`);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));


export function memberLabel(draft: SemanticModelDraft, member: string, locale: Locale): string {
  const [cubeName, dimension] = member.split(".");
  const cube = (Array.isArray(draft.native?.cubes) ? draft.native.cubes : []).find(
    (item): item is { name: string; dimensions?: unknown } =>
      typeof item === "object" && item !== null && (item as { name?: unknown }).name === cubeName,
  );
  const found = (Array.isArray(cube?.dimensions) ? cube.dimensions : []).find(
    (item): item is { name: string; title?: unknown } =>
      typeof item === "object" && item !== null && (item as { name?: unknown }).name === dimension,
  );
  return localizedText(
    draft.member_localizations?.[member],
    "title",
    locale,
    typeof found?.title === "string" && found.title ? found.title : (dimension ?? member),
  );
}










export function ModelRowPolicy({
  spaceId,
  code,
  draft,
  published,
  onSaved,
}: {
  spaceId: string;





  code: string;
  draft: SemanticModelDraft;
  published: boolean;

  onSaved?: () => void;
}) {
  const { locale } = useLocale();
  const client = useQueryClient();
  const once = useSingleFlight();
  const { tenant, actor } = useSpaceIdentity();
  const identity = `${tenant}:${actor}`;

  const environmentsKey = ["code", identity, spaceId, "environments"] as const;
  const repo = useQuery({
    queryKey: ["code", identity, spaceId],
    queryFn: ({ signal }) => api.get<CodeRepoSummary>(codeApi(spaceId), signal),
    enabled: !!actor,
  });
  const environments = useQuery({
    queryKey: environmentsKey,
    queryFn: ({ signal }) =>
      api.get<CodeEnvironmentOut[]>(codeApi(spaceId, "/environments"), signal),
    enabled: !!repo.data,
  });
  const production = environments.data?.find((item) => item.name === "production");
  const canBind = useCanBindRowPolicies(spaceId, repo.data?.level);
  const policies = useRowPolicies(spaceId, !!production);


  const [editing, setEditing] = useState<"row" | "column" | null>(null);
  const [choice, setChoice] = useState<RowPolicyChoice | undefined>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<ScopeOutcome | null>(null);

  const deploymentId = outcome?.kind === "deploying" ? outcome.deploymentId : null;
  const deployment = useQuery({
    queryKey: ["code", identity, spaceId, "deployment", deploymentId],
    enabled: !!deploymentId,
    queryFn: ({ signal }) =>
      api.get<CodeDeploymentDetail>(codeApi(spaceId, `/deployments/${deploymentId}`), signal),
    refetchInterval: (query) => (deploymentFinished(query.state.data?.status) ? false : 1500),
  });
  const finished = deploymentFinished(deployment.data?.status);
  useEffect(() => {

    if (finished) void client.invalidateQueries({ queryKey: environmentsKey });
  }, [finished, client]);

  const viewAccessOn = !!production?.row_policies?.[code]?.view_access;

  const accessGroups = useDataAccessGroups(spaceId, canBind && viewAccessOn);
  const uncovered =
    canBind && viewAccessOn && accessGroups.data
      ? uncoveredViews(draft.native, code, accessGroups.data)
      : [];

  if (!production) return null;

  const stored = production.row_policies?.[code];
  const current = summarizeChoice(stored);
  const ruleName = (id: string) => policies.data?.find((p) => p.id === id)?.name ?? id;

  function startEdit(part: "row" | "column") {
    setChoice(production?.row_policies?.[code]);
    setError("");
    setOutcome(null);
    setEditing(part);
  }

  async function save() {
    if (!production) return;
    await once(async () => {
      setSaving(true);
      setError("");
      try {
        const saved = await api.put<CodeRowPolicySaved>(
          codeApi(spaceId, "/environments/production/row-policies"),
          {
            row_policies: withChoice(production.row_policies ?? {}, code, choice),
            expected_revision: production.revision,
            deploy: published,
          },
        );
        setOutcome(outcomeOf(saved));
        setEditing(null);
        await client.invalidateQueries({ queryKey: environmentsKey });
        onSaved?.();
      } catch (cause) {

        setError(errorText(cause));
      } finally {
        setSaving(false);
      }
    });
  }

  const editor = (part: "row" | "column") => (
    <div className="space-y-2 border-t pt-2">
      <ul>
        <ModelRow
          spaceId={spaceId}
          code={code}
          modelId={draft.id}
          name={draft.name}
          choice={choice}
          policies={(policies.data ?? []).map((p) => ({ id: p.id, name: p.name }))}
          readOnly={false}
          showName={false}
          part={part}
          onChange={setChoice}
        />
      </ul>
      <p className="text-muted-foreground text-xs">
        {published ? translate("host:m_7af1f191ac6d") : translate("host:m_59f0995a86ee")}
      </p>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" disabled={saving || !choiceReady(choice)} onClick={() => void save()}>
          {published ? translate("host:m_ac060016de50") : translate("host:m_a3030bf8f16d")}
        </Button>
        <Button size="sm" variant="outline" disabled={saving} onClick={() => setEditing(null)}>
          {translate("host:m_2cd0f3be8738")}
        </Button>
      </div>
    </div>
  );

  const edit = (part: "row" | "column", disabled = false) =>
    canBind && editing !== part ? (
      <Button
        size="xs"
        variant="outline"
        disabled={disabled || editing !== null}
        onClick={() => startEdit(part)}
      >
        {translate("host:m_37090f456516")}
      </Button>
    ) : null;

  return (
    <div className="space-y-3 text-sm">
      <section className="space-y-2 rounded-lg border p-3" data-slot="model-row-permission">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-medium">{translate("common:codeRepo.modelEditor.rowPolicyTitle")}</h4>
          {edit("row")}
        </div>
        <p>
          {current.kind === "unset" && (
            <span className="text-warning">{translate("common:codeRepo.rowPolicy.unset")}</span>
          )}
          {current.kind === "unrestricted" && translate("common:codeRepo.rowPolicy.unrestricted")}
          {current.kind === "rule" &&
            current.rules.map((rule) => (
              <span key={rule.member} className="block">
                {translate("host:m_0ce9a80b8d07", {
                  v0: ruleName(rule.policyId),
                  v1: memberLabel(draft, rule.member, locale),
                })}
              </span>
            ))}
        </p>
        {current.kind === "rule" && current.rules.length > 1 && (
          <p className="text-muted-foreground text-xs">{translate("host:m_7886090f0627")}</p>
        )}
        {!!stored?.public_cubes?.length && (
          <p className="text-muted-foreground text-xs">
            {translate("host:m_c1ce5b437517", { v0: stored.public_cubes.join("、") })}
          </p>
        )}
        {editing === "row" && editor("row")}
        <PermissionLink spaceId={spaceId} tab="rules" label={translate("host:m_57325348e6b1")} />
      </section>
      <section className="space-y-2 rounded-lg border p-3" data-slot="model-column-permission">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-medium">{translate("host:m_d5f6e2640f2f")}</h4>
          {edit("column", current.kind === "unset")}
        </div>
        <p>{viewAccessOn ? translate("host:m_0e7b6c6c9214") : translate("host:m_76dd8b9153ba")}</p>
        {canBind && current.kind === "unset" && (
          <p className="text-muted-foreground text-xs">{translate("host:m_2fda97ee715d")}</p>
        )}
        {uncovered.length > 0 && (
          <p role="alert" className="text-destructive text-xs">
            {translate("host:m_11d46fd63637", { v0: uncovered.join("、") })}
          </p>
        )}
        {editing === "column" && editor("column")}
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <PermissionLink spaceId={spaceId} tab="groups" label={translate("host:m_27d8e1262ed4")} />
          <PermissionLink spaceId={spaceId} tab="people" label={translate("host:m_9e0c9e3de41e")} />
        </div>
      </section>
      {!canBind && (
        <p role="status" className="text-muted-foreground text-xs">
          {translate("host:m_e16db2f8979a")}
        </p>
      )}
      {outcome?.kind === "saved" && (
        <p role="status" className="text-xs">
          {translate(SAVED_ONLY[outcome.reason])}
        </p>
      )}
      {outcome?.kind === "deploying" && (
        <DeploymentLine deployment={deployment.data} loadError={deployment.isError} />
      )}
    </div>
  );
}


function PermissionLink({
  spaceId,
  tab,
  label,
}: {
  spaceId: string;
  tab: DataPermissionTab;
  label: string;
}) {
  const href = settingsHref(
    { scope: "spaces", section: "row-policy", targetSpace: spaceId },
    new URLSearchParams({ tab }),
  );
  return (
    <Link
      href={href}
      className="text-primary inline-flex items-center gap-0.5 text-xs underline-offset-2 hover:underline"
    >
      {label}
      <ChevronRight className="size-3" />
    </Link>
  );
}





export function DataPermissionInfo() {
  const [more, setMore] = useState(false);
  return (
    <Popover onOpenChange={(open) => !open && setMore(false)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={translate("host:m_4cffce2eeabc")}
          className="text-muted-foreground hover:text-foreground inline-flex"
          data-slot="data-permission-info"
        >
          <CircleAlert className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2 text-xs leading-relaxed" align="start">
        <p>{translate("host:m_ebb9deef5842")}</p>
        {more ? (
          <>
            <p>{translate("host:m_bcfa535440b8")}</p>
            <p>{translate("host:m_ff013fff199b")}</p>
            <p>{translate("host:m_46d7d42f641a")}</p>
            <div className="flex gap-3">
              <Link
                href={docUrl("modeling/row-permissions")}
                className="text-primary hover:underline"
              >
                {translate("host:m_8914957fc91d")}
              </Link>
              <button
                type="button"
                className="text-muted-foreground hover:underline"
                onClick={() => setMore(false)}
              >
                {translate("host:m_afd4b783536b")}
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => setMore(true)}
          >
            {translate("host:m_92b2b2dec25e")}
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}


const SAVED_ONLY = {
  never_deployed: "host:m_4211a7333840",
  protected: "host:m_72adeed0f92c",
  unpublished: "host:m_46580753f2b8",
} as const;

function DeploymentLine({
  deployment,
  loadError,
}: {
  deployment: CodeDeploymentDetail | undefined;
  loadError: boolean;
}) {
  if (!deployment)
    return (
      <p role="status" className="text-muted-foreground text-xs">
        {loadError
          ? translate("host:m_ff3f7428101f")
          : translate("host:m_a1f68bb0a402", { v0: repoText("deploy.status.queued") })}
      </p>
    );
  if (deployment.status === "succeeded")
    return (
      <p role="status" className="flex items-center gap-1 text-xs text-emerald-600">
        <Check className="size-3.5" />
        {translate("host:m_8d544e154955")}
      </p>
    );
  if (deployment.status === "failed" || deployment.status === "cancelled")
    return (
      <p role="alert" className="text-destructive text-xs">
        {translate("host:m_148d8e502f99", {
          v0: deployment.error || repoText(`deploy.status.${deployment.status}`),
        })}
      </p>
    );
  return (
    <p role="status" className="text-muted-foreground text-xs">
      {translate("host:m_a1f68bb0a402", {
        v0: `${repoText(`deploy.status.${deployment.status}`)} · ${repoText(`deploy.phase.${deployment.phase}`)}`,
      })}
    </p>
  );
}
