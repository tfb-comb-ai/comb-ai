import type {
  CodeRowPolicySaved,
  ColumnMatch,
  ColumnSuggestions,
  RowPolicyChoice,
  RowPolicyKey,
} from "./contracts.gen";

export const percent = (rate: number) => `${Math.round(rate * 100)}%`;


export type MatchOption = {
  value: string;
  label: string;
  builtin: boolean;
  isDefault: boolean;

  hitRate: number | null;
};

type Named = { id: string; name: string };


export const defaultMatch = (keys: readonly RowPolicyKey[]) =>
  keys.find((k) => k.is_default)?.id ?? "code";





export const matchToSend = (picked: string | null) => picked ?? undefined;






export function recommendColumns(
  suggestions: ColumnSuggestions,
  match: string,
): { userColumn: string; valueColumn: string } | null {
  const best = suggestions.user.find((m) => m.user_match === match) ?? suggestions.user[0];
  if (!best) return null;
  return {
    userColumn: best.column,
    valueColumn: suggestions.columns.find((c) => c !== best.column) ?? "",
  };
}





export function matchChangeComparable(
  saved: { dataset_id: string; user_column: string; value_column: string },
  form: { datasetId: string; userColumn: string; valueColumn: string },
): boolean {
  return (
    saved.dataset_id === form.datasetId &&
    saved.user_column === form.userColumn &&
    saved.value_column === form.valueColumn
  );
}






export function matchOptions(
  builtins: readonly Named[],
  keys: readonly RowPolicyKey[],
  suggestions: readonly ColumnMatch[],
  column?: string,
  current?: string,
): MatchOption[] {
  const rate = (value: string) =>
    suggestions.find((s) => s.user_match === value && (column === undefined || s.column === column))
      ?.hit_rate ?? null;
  const all: MatchOption[] = [
    ...builtins.map((b) => ({
      value: b.id,
      label: b.name,
      builtin: true,
      isDefault: false,
      hitRate: rate(b.id),
    })),
    ...keys.map((k) => ({
      value: k.id,
      label: k.name,
      builtin: false,
      isDefault: k.is_default,
      hitRate: rate(k.id),
    })),
  ];
  if (current && !all.some((o) => o.value === current))
    all.push({
      value: current,
      label: current,
      builtin: false,
      isDefault: false,
      hitRate: rate(current),
    });

  const taken = new Set(all.filter((o) => o.builtin).map((o) => o.label));
  const seen = new Set<string>();
  for (const o of all) {
    if (!o.builtin && (taken.has(o.label) || seen.has(o.label)))
      o.label = `${o.label}（${o.value}）`;
    seen.add(o.label);
  }
  return [...all.filter((o) => o.isDefault), ...all.filter((o) => !o.isDefault)];
}





export const canBindRowPolicies = (
  level: string | undefined,
  permissions: readonly string[] | undefined,
) => level === "admin" || (permissions ?? []).includes("rowpolicy.bind");





export const canViewAsOthers = (
  level: string | undefined,
  permissions: readonly string[] | undefined,
) => canBindRowPolicies(level, permissions) || (permissions ?? []).includes("rowpolicy.manage");




export type Rule = { policyId: string; member: string };


export type ChoiceSummary =
  { kind: "unset" } | { kind: "unrestricted" } | { kind: "rule"; rules: Rule[] };


export function rulesOf(choice: RowPolicyChoice | undefined): Rule[] {
  if (!choice || choice.unrestricted) return [];
  if (choice.rules?.length)
    return choice.rules.map((r) => ({ policyId: r.policy_id, member: r.member }));
  return [{ policyId: choice.policy_id ?? "", member: choice.member ?? "" }];
}





export function withRules(choice: RowPolicyChoice, rules: readonly Rule[]): RowPolicyChoice {
  const { policy_id: _p, member: _m, rules: _r, ...rest } = choice;
  if (rules.length === 1) return { ...rest, policy_id: rules[0].policyId, member: rules[0].member };
  return { ...rest, rules: rules.map((r) => ({ policy_id: r.policyId, member: r.member })) };
}


export const MAX_RULES = 5;

export function summarizeChoice(choice: RowPolicyChoice | undefined): ChoiceSummary {
  if (!choice) return { kind: "unset" };
  if (choice.unrestricted) return { kind: "unrestricted" };
  return { kind: "rule", rules: rulesOf(choice) };
}





export function withChoice(
  current: Readonly<Record<string, RowPolicyChoice>>,
  code: string,
  next: RowPolicyChoice | undefined,
): Record<string, RowPolicyChoice> {
  const { [code]: _old, ...rest } = current;
  return next ? { ...rest, [code]: next } : rest;
}


export function choiceReady(choice: RowPolicyChoice | undefined): boolean {
  const summary = summarizeChoice(choice);
  if (summary.kind !== "rule") return true;
  const members = summary.rules.map((r) => r.member.trim());
  return (
    summary.rules.length > 0 &&
    summary.rules.every((r) => !!r.policyId) &&
    members.every(Boolean) &&
    new Set(members).size === members.length
  );
}






export type ScopeOutcome =
  | { kind: "deploying"; deploymentId: string }
  | { kind: "saved"; reason: "never_deployed" | "protected" | "unpublished" };

export function outcomeOf(
  saved: Pick<CodeRowPolicySaved, "deployment_id" | "deploy_skipped">,
): ScopeOutcome {
  if (saved.deployment_id) return { kind: "deploying", deploymentId: saved.deployment_id };

  return { kind: "saved", reason: saved.deploy_skipped ?? "unpublished" };
}


export const deploymentFinished = (status: string | undefined) =>
  status === "succeeded" || status === "failed" || status === "cancelled";
