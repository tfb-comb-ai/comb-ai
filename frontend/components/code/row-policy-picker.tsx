"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import { codeApi } from "@/lib/code-repo";
import type {
  CodeResource,
  CodeRowPolicyCandidate,
  CodeResourceDocument,
  MemberMatch,
  RowPolicyChoice,
} from "@/lib/contracts.gen";
import { publicCubeCandidates, switchMode } from "@/lib/data-access";
import { MAX_RULES, percent, rulesOf, withRules, type Rule } from "@/lib/row-policy";
import { useRowPolicies } from "@/lib/row-policy-hooks";

const t = (key: string) => translate(`common:codeRepo.rowPolicy.${key}`);
type Choices = Record<string, RowPolicyChoice>;
type Mode = "unset" | "unrestricted" | "rule";

const modeOf = (choice: RowPolicyChoice | undefined): Mode =>
  !choice ? "unset" : choice.unrestricted ? "unrestricted" : "rule";


function useMembers(spaceId: string, code: string, enabled: boolean) {
  return useQuery({
    queryKey: ["code-row-policy-members", spaceId, code],
    enabled,
    queryFn: async ({ signal }) => {
      const doc = await api.get<CodeResourceDocument>(
        codeApi(spaceId, `/resources/model/${encodeURIComponent(code)}`),
        signal,
      );
      const native = doc.definition?.native;
      const cubes = ((native as { cubes?: unknown[] } | undefined)?.cubes ?? []) as {
        name: string;
        dimensions?: { name: string }[];
      }[];
      return {
        native,
        members: cubes.flatMap((cube) =>
          (cube.dimensions ?? []).map((d) => `${cube.name}.${d.name}`),
        ),
      };
    },
  });
}






function useSuggestedMembers(policyId: string | undefined, modelId: string) {
  return useQuery({
    queryKey: ["row-policy-suggest-member", policyId, modelId],
    enabled: !!policyId,
    retry: false,
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      api.post<MemberMatch[]>(
        `/row-policies/${encodeURIComponent(policyId!)}/suggest-member/${encodeURIComponent(modelId)}`,
        undefined,
        signal,
      ),
  });
}


function memberOptions(
  all: readonly string[],
  suggested: readonly MemberMatch[],
): { member: string; overlap: number | null }[] {
  const ranked = [...suggested].sort((a, b) => b.overlap - a.overlap);
  const seen = new Set(ranked.map((m) => m.member));
  return [
    ...ranked.map((m) => ({ member: m.member, overlap: m.overlap })),
    ...all.filter((member) => !seen.has(member)).map((member) => ({ member, overlap: null })),
  ];
}


function RuleRow({
  rule,
  modelId,
  members,
  policies,
  readOnly,
  list,
  onChange,
  onRemove,
}: {
  rule: Rule;
  modelId: string;
  members: readonly string[];
  policies: { id: string; name: string }[];
  readOnly: boolean;
  list: string;
  onChange: (next: Rule) => void;
  onRemove?: () => void;
}) {
  const suggested = useSuggestedMembers(rule.policyId || undefined, modelId);
  const options = useMemo(
    () => memberOptions(members, suggested.data ?? []),
    [members, suggested.data],
  );
  return (
    <div className="flex items-center gap-2">
      <div className="grid flex-1 grid-cols-2 gap-2">
        <Select
          value={rule.policyId || undefined}
          disabled={readOnly}
          onValueChange={(value) => onChange({ ...rule, policyId: value })}
        >
          <SelectTrigger aria-label={t("policy")} className="w-full">
            <SelectValue placeholder={t("policy")} />
          </SelectTrigger>
          <SelectContent>
            {policies.map((policy) => (
              <SelectItem key={policy.id} value={policy.id}>
                {policy.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label={t("member")}
          placeholder={t("memberPlaceholder")}
          value={rule.member}
          readOnly={readOnly}
          onChange={(event) => onChange({ ...rule, member: event.target.value })}
          list={list}
          spellCheck={false}
          className="font-mono text-xs"
        />
        <datalist id={list}>
          {options.map(({ member, overlap }) => (
            <option
              key={member}
              value={member}
              label={overlap === null ? undefined : percent(overlap)}
            />
          ))}
        </datalist>
      </div>
      {onRemove && !readOnly && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={translate("host:m_19eb6968aa99")}
          title={translate("host:m_19eb6968aa99")}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );
}






export function ModelRow({
  spaceId,
  code,
  modelId = code,
  name,
  choice,
  policies,
  readOnly,
  showName = true,
  part = "all",
  gone = false,
  pending = false,
  effect,
  onChange,
}: {
  spaceId: string;
  code: string;
  modelId?: string;
  name: string;
  choice: RowPolicyChoice | undefined;
  policies: { id: string; name: string }[];
  readOnly: boolean;
  showName?: boolean;




  part?: "all" | "row" | "column";

  gone?: boolean;

  pending?: boolean;

  effect?: boolean;
  onChange: (next: RowPolicyChoice | undefined) => void;
}) {
  const mode = modeOf(choice);
  const members = useMembers(spaceId, code, mode === "rule");
  const rules = mode === "rule" ? rulesOf(choice) : [];

  const filtered = new Set(rules.map((r) => r.member.split(".")[0]));
  const tables = publicCubeCandidates(members.data?.native, undefined).filter(
    (table) => !filtered.has(table),
  );
  const list = `code-row-policy-members-${code}`;
  const setRules = (next: Rule[]) => choice && onChange(withRules(choice, next));
  return (
    <li className={cn("space-y-1.5", part === "all" && "rounded-sm border p-2")}>
      {part !== "column" && (
        <>
          <div className="flex items-center gap-2">
            {showName ? (
              <span className="min-w-0 flex-1 truncate" title={code}>
                {name} <code className="text-muted-foreground text-xs">{code}</code>
                {gone && (
                  <span className="text-destructive ml-1.5 text-xs" data-testid="row-policy-gone">

                    {translate("host:m_f4580efaec32")}
                  </span>
                )}
                {pending && (
                  <span
                    className="text-muted-foreground ml-1.5 text-xs"
                    data-testid="row-policy-pending"
                  >
                    {translate("host:m_8eb69dfdd475")}
                  </span>
                )}
                {effect && (
                  <span
                    className="text-muted-foreground ml-1.5 text-xs"
                    data-testid="row-policy-effect"
                    title={translate("host:m_de4b123cee64")}
                  >

                    {translate("host:m_f4ee02017ee2")}
                  </span>
                )}
              </span>
            ) : part === "all" ? (
              <span className="flex-1" />
            ) : null}
            <Select
              value={mode}
              disabled={readOnly}
              onValueChange={(value) =>
                onChange(
                  switchMode(
                    choice,
                    value === "unset"
                      ? undefined
                      : value === "unrestricted"
                        ? { unrestricted: true }
                        : { policy_id: policies[0]?.id ?? "", member: "" },
                  ),
                )
              }
            >
              <SelectTrigger aria-label={t("mode")} className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unset">{t("unset")}</SelectItem>
                <SelectItem value="unrestricted">{t("unrestricted")}</SelectItem>
                <SelectItem value="rule">{t("rule")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {mode === "rule" && choice && (
            <div className="space-y-1.5">
              {rules.map((rule, index) => (
                <RuleRow
                  key={index}
                  rule={rule}
                  modelId={modelId}
                  members={members.data?.members ?? []}
                  policies={policies}
                  readOnly={readOnly}
                  list={`${list}-${index}`}
                  onChange={(next) => setRules(rules.map((r, i) => (i === index ? next : r)))}
                  onRemove={
                    rules.length > 1
                      ? () => setRules(rules.filter((_, i) => i !== index))
                      : undefined
                  }
                />
              ))}
              {rules.length > 1 && (
                <p className="text-muted-foreground text-xs">{translate("host:m_7886090f0627")}</p>
              )}
              {!readOnly && rules.length < MAX_RULES && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setRules([...rules, { policyId: policies[0]?.id ?? "", member: "" }])
                  }
                >
                  <Plus />
                  {translate("host:m_155da50c907e")}
                </Button>
              )}
            </div>
          )}
          {mode === "rule" && choice && tables.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium">{translate("host:m_b5313bd63188")}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {tables.map((table) => (
                  <Label key={table} className="font-mono text-xs font-normal">
                    <Checkbox
                      checked={(choice.public_cubes ?? []).includes(table)}
                      disabled={readOnly}
                      onCheckedChange={(checked) =>
                        onChange({
                          ...choice,
                          public_cubes:
                            checked === true
                              ? [...new Set([...(choice.public_cubes ?? []), table])]
                              : (choice.public_cubes ?? []).filter((t) => t !== table),
                        })
                      }
                    />
                    {table}
                  </Label>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">{translate("host:m_b87b28bcb890")}</p>
            </div>
          )}
        </>
      )}
      {part !== "row" && mode !== "unset" && choice && (
        <div className="space-y-1">
          <Label className="text-xs font-normal">
            <Checkbox
              checked={!!choice.view_access}
              disabled={readOnly}
              onCheckedChange={(checked) => onChange({ ...choice, view_access: checked === true })}
            />
            {translate("host:m_b8ca4d11adb0")}
          </Label>
          <p className="text-muted-foreground text-xs">{translate("host:m_c5a197d565a0")}</p>
        </div>
      )}
    </li>
  );
}






export function RowPolicyPicker({
  spaceId,
  value,
  readOnly = false,
  production,
  onChange,
}: {
  spaceId: string;
  value: Choices;
  readOnly?: boolean;

  production?: string[] | null;
  onChange: (next: Choices) => void;
}) {
  const resources = useQuery({
    queryKey: ["code-row-policy-models", spaceId],
    queryFn: ({ signal }) => api.get<CodeResource[]>(codeApi(spaceId, "/resources"), signal),
  });


  const pending = useQuery({
    queryKey: ["code-row-policy-candidates", spaceId],
    enabled: !readOnly,
    queryFn: ({ signal }) =>
      api.get<CodeRowPolicyCandidate[]>(codeApi(spaceId, "/row-policy-candidates"), signal),
  });
  const policies = useRowPolicies(spaceId);
  const models = new Map(
    (resources.data ?? []).filter((r) => r.kind === "model").map((r) => [r.code, r.name]),
  );
  const live = new Set(models.keys());
  const fresh = new Set<string>();
  for (const m of pending.data ?? [])
    if (!models.has(m.code)) {
      models.set(m.code, m.name);
      fresh.add(m.code);
    }
  for (const code of Object.keys(value)) if (!models.has(code)) models.set(code, code);
  if (!models.size) return <p className="text-muted-foreground text-xs">{t("empty")}</p>;
  const options = (policies.data ?? []).map((p) => ({ id: p.id, name: p.name }));
  return (
    <ul className="space-y-1.5">
      {[...models].map(([code, name]) => (
        <ModelRow
          key={code}
          spaceId={spaceId}
          code={code}
          name={name}
          choice={value[code]}
          policies={options}
          readOnly={readOnly}
          gone={resources.isSuccess && !live.has(code) && !fresh.has(code)}
          pending={fresh.has(code)}
          effect={!!production?.includes(code)}
          onChange={(next) => {
            const { [code]: _old, ...rest } = value;
            onChange(next ? { ...rest, [code]: next } : rest);
          }}
        />
      ))}
    </ul>
  );
}
