"use client";
import { translate } from "@/i18n/runtime";
import { useQuery } from "@tanstack/react-query";
import { Eye, ShieldCheck, User, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { UserRef } from "@/components/user-ref";
import { api } from "@/lib/api";
import { useGovernance } from "@/lib/authorization-hooks";
import { confirmDialog } from "@/lib/confirm";
import type {
  AccessCatalogModel,
  AccessGrantProblem,
  AccessGroupView,
  DataAccessGroupOut,
  PolicyMember,
  SpaceSummary,
} from "@/lib/contracts.gen";
import {
  fieldsReady,
  groupUsage,
  problemLabel,
  problemOf,
  restricted,
  viewKey,
} from "@/lib/data-access";
import {
  useDataAccessGroupWrite,
  useDataAccessGroups,
  useRowPolicies,
} from "@/lib/row-policy-hooks";
import { settingsHref } from "@/lib/settings-route";
import { AccessTree } from "./access-tree";
import { MemberEditor } from "./member-editor";
import { useSpaceResource } from "@/lib/space-hooks";
import { canReadSpaceRoster } from "@/lib/space-role-assignments";
import { QueryError } from "./space-settings";





export function useCatalog(spaceId: string, enabled = true) {
  return useQuery({
    queryKey: ["data-access-catalog", spaceId],
    queryFn: ({ signal }) =>
      api.get<AccessCatalogModel[]>(
        `/data-access-groups/catalog?space_id=${encodeURIComponent(spaceId)}`,
        signal,
      ),
    enabled: !!spaceId && enabled,
  });
}





export function MemberChips({
  members,
  space,
}: {
  members: readonly PolicyMember[];
  space: SpaceSummary;
}) {
  const people = useSpaceResource(space.id, "members", canReadSpaceRoster(space.permissions));
  const groups = useGovernance(space.id, "groups");
  if (!members.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {members.map((m) => (
        <Badge
          key={`${m.kind}:${m.id}`}
          variant={m.kind === "group" ? "default" : "secondary"}
          className="gap-1 text-xs"
          data-access-member={m.kind}
        >
          {m.kind === "group" ? <Users className="size-3" /> : <User className="size-3" />}
          {m.kind === "group" ? (
            (groups.data?.find((g) => g.id === m.id)?.name ?? m.id)
          ) : (
            <UserRef
              id={m.id}
              name={people.data?.find((p) => p.user_id === m.id)?.display_name}
              space={space.id}
              spacePerms={space.permissions}
            />
          )}
        </Badge>
      ))}
    </div>
  );
}


export function DataAccessGroups({ space }: { space: SpaceSummary }) {
  const canManage = space.permissions.includes("rowpolicy.manage") && !space.archived;
  const groups = useDataAccessGroups(space.id);
  const write = useDataAccessGroupWrite();
  const [editing, setEditing] = useState<DataAccessGroupOut | "new" | null>(null);
  const remove = async (group: DataAccessGroupOut) => {
    if (!(await confirmDialog({ title: translate("host:m_3593a83e7278", { v0: group.name }) })))
      return;
    write.mutate(
      { method: "DELETE", path: `/${encodeURIComponent(group.id)}` },
      { onError: (error) => toast.error(error.message) },
    );
  };
  const catalog = useCatalog(space.id, canManage);
  const viewTitle = (v: AccessGroupView, problemTitle?: string) =>
    catalog.data?.find((m) => m.model === v.model)?.views.find((e) => e.view === v.view)?.title ||
    problemTitle ||
    v.view;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{translate("host:m_f93cd3ed4c52")}</CardTitle>
        {canManage && (
          <Button size="sm" onClick={() => setEditing("new")}>
            {translate("host:m_a69c8a271e10")}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground text-sm">{translate("host:m_257daf6629ce")}</p>
        <div className="flex flex-col gap-4">
          <QueryError error={groups.error} />

          <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
            <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl">
              <DialogHeader>
                <DialogTitle>
                  {editing === "new"
                    ? translate("host:m_a69c8a271e10")
                    : `${translate("common:edit")} · ${editing?.name ?? ""}`}
                </DialogTitle>
                <DialogDescription>{translate("host:m_257daf6629ce")}</DialogDescription>
              </DialogHeader>
              {editing !== null && (
                <div className="min-h-0 overflow-y-auto overscroll-contain pr-1">
                  <GroupEditor
                    key={editing === "new" ? "new" : editing.id}
                    space={space}
                    group={editing === "new" ? null : editing}
                    onDone={() => setEditing(null)}
                  />
                </div>
              )}
            </DialogContent>
          </Dialog>
          {groups.data?.length === 0 && (
            <p className="text-muted-foreground text-sm">{translate("host:m_4c3abf2c5217")}</p>
          )}
          <ul className="flex flex-col gap-2">
            {(groups.data ?? []).map((group) => (
              <li key={group.id} className="flex items-center gap-3 rounded-md border p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{group.name}</p>
                  <p className="text-muted-foreground text-xs">
                    {translate("host:m_2664e46ab110", {
                      v0: group.views.length,
                      v1: group.members.length,
                    })}
                  </p>
                  <div className="mt-1">
                    <MemberChips members={group.members} space={space} />
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {group.views.map((view) => {
                      const problem = problemOf(group.problems, view);
                      const stale = problemLabel(problem);
                      return (
                        <Badge
                          key={viewKey(view)}
                          variant={stale ? "outline" : "secondary"}
                          className={stale ? "text-muted-foreground text-xs" : "text-xs"}
                          title={`${problem?.model_name ? `${problem.model_name} · ` : ""}${view.view}`}
                          data-stale={stale ? problem?.status : undefined}
                        >
                          {viewTitle(view, problem?.view_title)}
                          {stale
                            ? `（${stale}）`
                            : restricted(view)
                              ? `（${translate("host:m_7bc4653c1eb9")}）`
                              : ""}
                        </Badge>
                      );
                    })}
                  </div>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(group)}>
                      {translate("common:edit")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void remove(group)}>
                      {translate("common:settings.action.delete")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}

function GroupEditor({
  space,
  group,
  onDone,
}: {
  space: SpaceSummary;
  group: DataAccessGroupOut | null;
  onDone: () => void;
}) {
  const write = useDataAccessGroupWrite();
  const catalog = useCatalog(space.id);
  const models = catalog.data ?? [];
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [members, setMembers] = useState<PolicyMember[]>(() => group?.members ?? []);
  const [views, setViews] = useState<AccessGroupView[]>(group?.views ?? []);
  const save = () => {
    const body = {
      name,
      description,
      members,
      views,
    };
    write.mutate(
      group
        ? {
            method: "PUT",
            path: `/${encodeURIComponent(group.id)}`,
            body: { ...body, expected_revision: group.revision },
          }
        : { method: "POST", path: "", body: { ...body, space_id: space.id } },
      {
        onSuccess: (saved) => {
          toast.success(
            saved?.deployment_id
              ? translate("host:m_d9d2e49a6f8c")
              : translate("host:m_1bd91a7d0c53"),
          );
          onDone();
        },
      },
    );
  };
  return (
    <div>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="dag-name">{translate("common:name")}</FieldLabel>
          <Input
            id="dag-name"
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="dag-description">{translate("common:description")}</FieldLabel>
          <Textarea
            id="dag-description"
            value={description}
            maxLength={2000}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel>{translate("common:settings.member")}</FieldLabel>
          <MemberEditor space={space} value={members} onChange={setMembers} />
        </Field>
        <Field>
          <FieldLabel>{translate("host:m_1c5c06713870")}</FieldLabel>
          <QueryError error={catalog.error} />
          {catalog.isSuccess && models.length === 0 && (
            <p className="text-muted-foreground text-xs">{translate("host:m_7fac321b8a83")}</p>
          )}
          <AccessTree catalog={models} value={views} onChange={setViews} />
          <StaleGrants
            items={(group?.problems ?? []).filter((p) => views.some((v) => sameGrant(v, p)))}
            onRemove={(gone) =>
              setViews((prev) => prev.filter((v) => !gone.some((p) => sameGrant(v, p))))
            }
          />
          <p className="text-muted-foreground text-xs">{translate("host:m_b78d1de7822e")}</p>
          <p className="text-muted-foreground text-xs">{translate("host:m_b76680ba1615")}</p>
        </Field>
      </FieldGroup>
      <QueryError error={write.error} />
      <div className="mt-3 flex gap-2">
        <Button
          size="sm"
          disabled={!name.trim() || !fieldsReady(views) || write.isPending}
          onClick={save}
        >
          {translate("common:save")}
        </Button>
        <Button size="sm" variant="outline" onClick={onDone}>
          {translate("common:cancel")}
        </Button>
      </div>
    </div>
  );
}

const sameGrant = (a: { model: string; view: string }, b: { model: string; view: string }) =>
  a.model === b.model && a.view === b.view;






type StaleItem = Pick<AccessGrantProblem, "model" | "view"> &
  Partial<Pick<AccessGrantProblem, "status" | "missing_fields" | "model_name" | "view_title">>;

export function StaleGrants({
  items,
  onRemove,
  title = translate("host:m_575f347bd312"),
}: {
  items: readonly StaleItem[];
  onRemove: (items: StaleItem[]) => void;
  title?: string;
}) {
  if (!items.length) return null;
  return (
    <div className="mt-2 space-y-1.5 rounded-md border border-dashed p-2 text-xs" data-stale-grants>
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{title}</span>
        {items.length > 1 && (
          <Button size="sm" variant="ghost" onClick={() => onRemove([...items])}>
            {translate("host:m_8783e02403ba")}
          </Button>
        )}
      </div>
      <p className="text-muted-foreground">{translate("host:m_212a04a60ae2")}</p>
      <ul className="space-y-1">
        {items.map((p) => (
          <li key={`${p.model}\u0000${p.view}`} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate" title={`${p.model} · ${p.view}`}>
              {p.model_name || p.model} · {p.view_title || p.view}
              <span className="text-muted-foreground">（{problemLabel(p)}）</span>
            </span>
            <Button size="sm" variant="outline" onClick={() => onRemove([p])}>
              {translate("host:m_6135d4159e89")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}





export function GroupDataScope({ group, space }: { group: { id: string }; space: SpaceSummary }) {
  const accessGroups = useDataAccessGroups(space.id);
  const rules = useRowPolicies(space.id);
  if (!accessGroups.data || !rules.data) return null;
  const usage = groupUsage(group.id, accessGroups.data, rules.data);
  const empty = !usage.accessGroups.length && !usage.rules.length;
  return (
    <div className="mt-3 space-y-1.5 rounded-md border border-dashed p-2 text-xs" data-group-scope>
      {empty ? (
        <p className="text-muted-foreground">{translate("host:m_f57557da8100")}</p>
      ) : (
        <>
          <p className="text-muted-foreground">{translate("host:m_e4ad668a5ad5")}</p>
          {usage.accessGroups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-muted-foreground flex items-center gap-1">
                <ShieldCheck className="size-3.5" />
                {translate("host:m_92b67738c9ea")}
              </span>
              {usage.accessGroups.map((g) => (
                <Badge key={g.id} variant="outline">
                  {g.name}
                </Badge>
              ))}
            </div>
          )}
          {usage.rules.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-muted-foreground flex items-center gap-1">
                <Eye className="size-3.5" />
                {translate("host:m_b02963359420")}
              </span>
              {usage.rules.map((r) => (
                <Badge key={r.id} variant="outline">
                  {r.name}
                </Badge>
              ))}
            </div>
          )}
        </>
      )}
      <Link
        className="text-primary inline-block underline-offset-2 hover:underline"
        href={settingsHref({ scope: "spaces", section: "row-policy", targetSpace: space.id })}
      >
        {translate("host:m_19830da83fcd")}
      </Link>
    </div>
  );
}
