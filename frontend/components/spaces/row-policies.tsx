"use client";
import { translate } from "@/i18n/runtime";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/lib/api";
import { confirmDialog } from "@/lib/confirm";
import { formatInstant } from "@/lib/format";
import type {
  ColumnSuggestions,
  MatchChange,
  RowPolicyKey,
  PolicyMember,
  RowPolicyOut,
  SpaceSummary,
} from "@/lib/contracts.gen";
import {
  defaultMatch,
  matchChangeComparable,
  matchOptions,
  matchToSend,
  percent,
  recommendColumns,
} from "@/lib/row-policy";
import {
  suggestColumns,
  useMatchChange,
  useScopeChange,
  useMatchKeys,
  useRowPolicies,
  useRowPolicyWrite,
} from "@/lib/row-policy-hooks";
import { MemberChips } from "./data-access-groups";
import { MemberEditor } from "./member-editor";
import { QueryError } from "./space-settings";
import { RowPolicyReportDialog } from "./row-policy-report";

type Dataset = { id: string; name: string; space_id: string | null };

type Match = string;
const builtinMatches = () => [
  { id: "code", name: translate("host:m_aeb503721b21") },
  { id: "email", name: translate("host:m_73075237fd0f") },
  { id: "name", name: translate("host:m_50b5b1d2abef") },
];

const matchLabel = (match: Match, keys: readonly RowPolicyKey[] = []) =>
  matchOptions(builtinMatches(), keys, [], undefined, match).find((o) => o.value === match)
    ?.label ?? match;


const SOURCE_KEYS: Record<string, string> = {
  dataset: "host:m_cf93c46e2af9",
  upload: "host:m_9e07e3c0532d",
  push: "host:m_feb74358b33e",
  package: "host:m_8ab2872a83c4",
};


export function RowPolicies({ space }: { space: SpaceSummary }) {
  const canManage = space.permissions.includes("rowpolicy.manage") && !space.archived;
  const policies = useRowPolicies(space.id);
  const keys = useMatchKeys().data;
  const [editing, setEditing] = useState<RowPolicyOut | "new" | null>(null);
  const [reportOf, setReportOf] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{translate("host:m_73edd773942c")}</CardTitle>
        {canManage && (
          <Button size="sm" onClick={() => setEditing("new")}>
            {translate("host:m_af89131d3056")}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground text-sm">{translate("host:m_c759afb4d341")}</p>
        <QueryError error={policies.error} />
        <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
          <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl" data-row-policy-editor>
            <DialogHeader>
              <DialogTitle>
                {editing === "new"
                  ? translate("host:m_af89131d3056")
                  : `${translate("host:m_051836569928")} · ${editing?.name ?? ""}`}
              </DialogTitle>
              <DialogDescription>{translate("host:m_c759afb4d341")}</DialogDescription>
            </DialogHeader>
            {editing !== null && (
              <PolicyEditor
                key={editing === "new" ? "new" : editing.id}
                space={space}
                policy={editing === "new" ? null : editing}
                onDone={(saved) => {
                  setEditing(null);
                  if (saved) setReportOf(saved.id);
                }}
              />
            )}
          </DialogContent>
        </Dialog>
        {policies.data?.length === 0 && (
          <p className="text-muted-foreground text-sm">{translate("host:m_fd8344e1b778")}</p>
        )}
        {policies.data?.map((p) => (
          <div
            key={p.id}
            className="flex flex-col gap-2 rounded-md border p-3"
            data-row-policy={p.name}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{p.name}</p>
                <p className="text-muted-foreground text-xs">
                  {translate("host:m_a04c30825ed6")}：
                  {p.dataset_name ? `${p.dataset_name}（${p.dataset_id}）` : p.dataset_id} ·{" "}
                  {translate("host:m_a070e0b4cda4")} {p.user_column}（
                  {matchLabel(p.user_match, keys)}） · {translate("host:m_0c54de81aada")}{" "}
                  {p.value_column}
                </p>
                <p className="text-muted-foreground text-xs" data-row-policy-version>
                  {translate("host:m_cdb39b054301")}
                  {p.data_version
                    ? formatInstant(p.data_version.created_at) +
                      (p.data_version.source && SOURCE_KEYS[p.data_version.source]
                        ? ` ${translate(SOURCE_KEYS[p.data_version.source])}`
                        : "") +
                      (p.data_version.rows == null
                        ? ""
                        : ` · ${translate("host:m_df4fb2cfbf79", { v0: p.data_version.rows })}`)
                    : translate("host:m_36961735f113")}
                </p>
                <p className="text-muted-foreground text-xs" data-row-policy-stale-scope>
                  {translate("host:m_f05fcd46034d")}
                </p>
                {(p.unrestricted_members ?? []).length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                    <span className="text-muted-foreground">
                      {translate("host:m_549b6717b3f4")}
                    </span>
                    <MemberChips members={p.unrestricted_members ?? []} space={space} />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {p.used_by.length > 0 && <UsedBy policy={p} />}
                {canManage && (
                  <>
                    <Button variant="outline" size="sm" onClick={() => setReportOf(p.id)}>
                      {translate("host:m_538160c27788")}
                    </Button>
                    <Button variant="outline" size="sm" asChild>
                      <Link
                        href={
                          p.owner_dataset_id
                            ? `/admin/collections/edit?id=${encodeURIComponent(p.owner_dataset_id)}`
                            : `/admin/datasets/edit?id=${encodeURIComponent(p.dataset_id)}`
                        }
                      >
                        {translate("host:m_70ae4c0cfe16")}
                      </Link>
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setEditing(p)}>
                      {translate("host:m_051836569928")}
                    </Button>
                    <DeleteButton policy={p} />
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
        <RowPolicyReportDialog
          policyId={reportOf}
          title={policies.data?.find((p) => p.id === reportOf)?.name ?? ""}
          space={space}
          onClose={() => setReportOf(null)}
        />
      </CardContent>
    </Card>
  );
}


function UsageList({ policy }: { policy: RowPolicyOut }) {
  const detail = policy.used_by_detail ?? [];
  const hidden = policy.used_by.length - detail.length;
  return (
    <ul className="flex flex-col gap-1 text-sm" data-row-policy-usage>
      {detail.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-1.5">
          <Link
            className="font-medium underline-offset-4 hover:underline"
            href={`/models/edit?id=${encodeURIComponent(m.id)}`}
          >
            {m.name}
          </Link>
          <span className="text-muted-foreground text-xs">
            {translate("host:m_ab61f681695d", { v0: m.member })}
          </span>
          <Badge variant={m.live ? "secondary" : "outline"}>
            {translate(m.live ? "host:m_dc1d88dc378c" : "host:m_3b67a4f5c638")}
          </Badge>
        </li>
      ))}
      {hidden > 0 && (
        <li className="text-muted-foreground text-xs">
          {translate("host:m_fbdb89be1088", { v0: hidden })}
        </li>
      )}
    </ul>
  );
}

function UsedBy({ policy }: { policy: RowPolicyOut }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" data-row-policy-used-by>
          {translate("host:m_da603c238d0c")} {policy.used_by.length}
          <ChevronDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <UsageList policy={policy} />
      </PopoverContent>
    </Popover>
  );
}

function PolicyEditor({
  space,
  policy,
  onDone,
}: {
  space: SpaceSummary;
  policy: RowPolicyOut | null;
  onDone: (saved?: RowPolicyOut) => void;
}) {
  const write = useRowPolicyWrite();
  const datasets = useQuery({
    queryKey: ["table-data", "datasets"],
    queryFn: ({ signal }) => api.get<Dataset[]>("/table-data/datasets", signal),
  });
  const [name, setName] = useState(policy?.name ?? "");
  const [datasetId, setDatasetId] = useState(policy?.dataset_id ?? "");
  const [userColumn, setUserColumn] = useState(policy?.user_column ?? "");
  const keysQuery = useMatchKeys();
  const keys = keysQuery.data ?? [];


  const [picked, setMatch] = useState<Match | null>(policy?.user_match ?? null);
  const match = picked ?? (keysQuery.isSuccess ? defaultMatch(keys) : "");
  const [valueColumn, setValueColumn] = useState(policy?.value_column ?? "");
  const [everything, setEverything] = useState<PolicyMember[]>(
    () => policy?.unrestricted_members ?? [],
  );
  const [hints, setHints] = useState<ColumnSuggestions | null>(null);
  const pick = async (id: string) => {
    setDatasetId(id);
    try {
      const result = await suggestColumns(id);
      setHints(result);

      const best = recommendColumns(result, match);
      if (best && !policy) {
        setUserColumn(best.userColumn);
        setValueColumn(best.valueColumn);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  useEffect(() => {

    if (policy) suggestColumns(policy.dataset_id).then(setHints, () => undefined);
  }, [policy]);
  const columns = hints?.columns ?? (policy ? [policy.user_column, policy.value_column] : []);
  const options = matchOptions(builtinMatches(), keys, hints?.user ?? [], userColumn, match);
  const hit = options.find((o) => o.value === match)?.hitRate ?? null;


  const changed = !!policy && match !== policy.user_match;
  const comparable =
    !!policy && matchChangeComparable(policy, { datasetId, userColumn, valueColumn });
  const compare = changed && comparable;
  const change = useMatchChange(compare ? (policy?.id ?? null) : null, compare ? match : null);

  const scopeOn = !!policy && !comparable;
  const scope = useScopeChange(scopeOn ? (policy?.id ?? null) : null, {
    datasetId,
    userColumn,
    valueColumn,
    userMatch: match,

    unrestricted: everything,
  });
  const fields = {
    name,
    dataset_id: datasetId,
    user_column: userColumn,

    user_match: matchToSend(picked),
    value_column: valueColumn,
    unrestricted_members: everything,
  };
  const save = () =>
    write.mutate(
      policy
        ? {
            method: "PUT",
            path: `/${encodeURIComponent(policy.id)}`,
            body: { ...fields, expected_revision: policy.revision },
          }
        : { method: "POST", path: "", body: { ...fields, space_id: space.id } },
      {
        onSuccess: (saved) => {
          toast.success(translate("host:m_1bd91a7d0c53"));
          onDone(saved ?? undefined);
        },
      },
    );
  return (
    <>
      <div className="min-h-0 overflow-y-auto overscroll-contain pr-1">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="rp-name">{translate("host:m_18dba51b47c8")}</FieldLabel>
            <Input id="rp-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>{translate("host:m_a04c30825ed6")}</FieldLabel>
            <Select value={datasetId} onValueChange={pick}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder={translate("host:m_38a8626f53c6")} />
              </SelectTrigger>
              <SelectContent>
                {datasets.data
                  ?.filter((d) => d.space_id === space.id)
                  .map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              {translate("host:m_552874129a33")}{" "}
              <Link className="underline underline-offset-4" href="/admin/upload">
                {translate("host:m_99250b299abd")}
              </Link>
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel>{translate("host:m_a070e0b4cda4")}</FieldLabel>
            <div className="flex gap-2">
              <Select value={userColumn} onValueChange={setUserColumn}>
                <SelectTrigger className="flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {columns.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={match} onValueChange={setMatch}>
                <SelectTrigger className="w-56" aria-label={translate("host:m_e1f0f1cb1ab4")}>
                  <SelectValue placeholder={translate("host:m_e1f0f1cb1ab4")} />
                </SelectTrigger>
                <SelectContent>
                  {options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                      {o.isDefault && ` · ${translate("host:m_844b8cc8dff7")}`}
                      {o.hitRate !== null && ` · ${percent(o.hitRate)}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {userColumn && hints && (
              <FieldDescription>
                {hit === null
                  ? translate("host:m_441534d61373")
                  : `${translate("host:m_9cf4a5ae9bd7")} ${percent(hit)}`}
                {match === "name" && ` · ${translate("host:m_44eead48e6d4")}`}
              </FieldDescription>
            )}
            <QueryError error={keysQuery.error} />
          </Field>
          <Field>
            <FieldLabel>{translate("host:m_4f3975ef2b26")}</FieldLabel>
            <Select value={valueColumn} onValueChange={setValueColumn}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {columns
                  .filter((c) => c !== userColumn)
                  .map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <FieldDescription>{translate("host:m_81c88eeb7a07")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>{translate("host:m_549b6717b3f4")}</FieldLabel>
            <MemberEditor space={space} value={everything} onChange={setEverything} />
            <FieldDescription>{translate("host:m_7202c362704b")}</FieldDescription>
          </Field>
        </FieldGroup>
      </div>

      {compare && (
        <MatchChangeNotice
          label={matchLabel(match, keys)}
          change={change.data}
          error={change.error}
        />
      )}
      {scopeOn && <ScopeChangeNotice change={scope.data} error={scope.error} />}
      <QueryError error={write.error} />
      <div className="flex gap-2">
        <Button
          onClick={save}
          disabled={
            write.isPending ||
            !name ||
            !datasetId ||
            !userColumn ||
            !valueColumn ||

            (!policy && picked === null && keysQuery.isPending) ||

            (compare && change.isPending) ||

            (scopeOn && scope.isFetching)
          }
        >
          {translate("host:m_a3030bf8f16d")}
        </Button>
        <Button variant="outline" onClick={() => onDone()}>
          {translate("host:m_2cd0f3be8738")}
        </Button>
      </div>
    </>
  );
}

function MatchChangeNotice({
  label,
  change,
  error,
}: {
  label: string;
  change: MatchChange | undefined;
  error: Error | null;
}) {
  if (error) return <QueryError error={error} />;
  if (!change)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {translate("host:m_9f79bdc72506")}
      </p>
    );
  if (change.problem) return <p className="text-destructive text-sm">{change.problem}</p>;
  const names = (people: string[], total: number) =>
    people.join("、") + (total > people.length ? "…" : "");
  const same = change.lost === 0 && change.gained === 0;
  return (
    <div
      role="status"
      className={`flex flex-col gap-1 rounded-md border p-2 text-sm ${same ? "" : "border-warning"}`}
    >
      <p className="font-medium">
        {same
          ? translate("host:m_99d78e32c6b5", {
              v0: label,
              v1: change.before_people,
            })
          : translate("host:m_a4efcf24f013", {
              v0: label,
              v1: change.lost,
              v2: change.gained,
              v3: change.before_people,
              v4: change.after_people,
            })}
      </p>
      {change.lost > 0 && (
        <p className="text-muted-foreground">
          {translate("host:m_bcfc57ca4645", { v0: names(change.lost_names, change.lost) })}
        </p>
      )}
      {change.gained > 0 && (
        <p className="text-muted-foreground">
          {translate("host:m_3b5342c6a802", { v0: names(change.gained_names, change.gained) })}
        </p>
      )}
      <p className="text-muted-foreground text-xs">{translate("host:m_059a39219c65")}</p>
    </div>
  );
}


function scopeValues(values: string[], more = 0) {
  const shown = values.map((v) => (v === "*" ? translate("host:m_5c55a67935af") : v)).join("、");
  return more ? `${shown} +${more}` : shown;
}

function ScopeChangeNotice({
  change,
  error,
}: {
  change: MatchChange | undefined;
  error: Error | null;
}) {
  if (error)
    return (
      <div role="status" data-row-policy-scope-failed className="flex flex-col gap-1 text-sm">
        <p className="text-destructive">{translate("host:m_1e8749f5ebc2")}</p>
        <QueryError error={error} />
      </div>
    );
  const scope = change?.scope;
  if (!scope)
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {translate("host:m_1347924ca09c")}
      </p>
    );

  const same = scope.changed === 0 && !scope.truncated;
  return (
    <div
      role="status"
      data-row-policy-scope-change
      className={`flex flex-col gap-1 rounded-md border p-2 text-sm ${same && !scope.after_problem ? "" : "border-warning"}`}
    >
      {scope.after_problem && (
        <p className="text-destructive">
          {translate("host:m_4aaaf2352a5a", {
            v0: scope.after_problem,
          })}
        </p>
      )}
      {scope.before_problem && (
        <p className="text-muted-foreground">
          {translate("host:m_3fa40afe287a", { v0: scope.before_problem })}
        </p>
      )}
      <p className="font-medium">
        {same
          ? translate("host:m_ed9d03f8a885", { v0: scope.checked })
          : translate("host:m_8ba79d8d67c5", {
              v0: scope.changed,
              v1: scope.checked,
            })}
      </p>
      {scope.truncated && <p className="text-warning">{translate("host:m_d7afeea603d5")}</p>}
      {scope.people.length > 0 && (
        <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto">
          {scope.people.map((person) => (
            <li key={person.id} data-row-policy-scope-person>
              <span className="font-medium">{person.name}</span>
              {person.gained.length > 0 && (
                <span className="text-muted-foreground">
                  {" · "}
                  {translate("host:m_ee9a8c83d38d", {
                    v0: scopeValues(person.gained, person.gained_more),
                  })}
                </span>
              )}
              {person.lost.length > 0 && (
                <span className="text-muted-foreground">
                  {" · "}
                  {translate("host:m_10d62dfbc8e7", {
                    v0: scopeValues(person.lost, person.lost_more),
                  })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {scope.more > 0 && (
        <p className="text-muted-foreground">
          {translate("host:m_256f4bbc6732", { v0: scope.more })}
        </p>
      )}
      {scope.hidden > 0 && (
        <p className="text-muted-foreground">
          {translate("host:m_d429c133a1ac", { v0: scope.hidden })}
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        {scope.models.length > 0
          ? translate("host:m_748cd6f1c088", {
              v0: scope.models.join("、"),
            })
          : translate("host:m_5e71db849d09")}
      </p>
    </div>
  );
}

function DeleteButton({ policy }: { policy: RowPolicyOut }) {
  const write = useRowPolicyWrite();

  if (policy.used_by.length > 0)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} data-row-policy-delete-blocked>
            <Button variant="outline" size="sm" disabled className="pointer-events-none">
              {translate("host:m_2f9daa828907")}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent className="flex max-w-80 flex-col gap-2">
          <p>{translate("host:m_f90238702f0a")}</p>
          <UsageList policy={policy} />
        </TooltipContent>
      </Tooltip>
    );
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={write.isPending}
      onClick={async () => {
        const ok = await confirmDialog({
          title: translate("host:m_e5da45e0a0c9"),
          confirmLabel: translate("host:m_2f9daa828907"),
          destructive: true,
        });
        if (!ok) return;
        write.mutate(
          { method: "DELETE", path: `/${encodeURIComponent(policy.id)}` },
          { onError: (error) => toast.error(error.message) },
        );
      }}
    >
      {translate("host:m_2f9daa828907")}
    </Button>
  );
}
