"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Shield, Search, X } from "lucide-react";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ResourcePeoplePanel } from "./resource-people-panel";
import { UserPicker } from "@/components/user-picker";
import { UserRef } from "@/components/user-ref";
import { fromOption } from "@/lib/person-match";
import { ResourceSwitches } from "./resource-switches";
import { CodeValue } from "@/components/code-value";
import { codeOfInstance } from "@/lib/assistant/context-label";
import { useReportIndex } from "@/lib/report-code";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useGovernance, useGovernanceWrite, useResourceAccess } from "@/lib/authorization-hooks";
import { useSpaceResource } from "@/lib/space-hooks";
import { ApiError } from "@/lib/api";
import {
  effectiveAccessState,
  FOLDER_RESOURCE_KINDS,
  grantableForScope,
  grantKey,
  normalizeGrant,
  permissionPreset,
  presetActions,
  revokeScopedGrant,
  upsertScopedGrant,
  type AccessPreset,
  type GrantEffect,
  type GrantScope,
  type ScopedGrantDraft,
} from "@/lib/folder-access";
import type {
  SpaceSummary,
  ResourceSummary,
  ResourceAccess,
  ResourceGrant,
} from "@/lib/contracts.gen";
type ResourceAction = NonNullable<ResourceGrant["actions"]>[number];
type PermissionResource = Pick<ResourceSummary, "kind" | "id" | "name"> & { shared?: boolean };
import {
  GovernancePanel,
  GovernanceError,
  SelectionChecks,
  PermissionsExplanation,
} from "./governance-shared";

export function SpaceResources({ space, onlyKind }: { space: SpaceSummary; onlyKind?: string }) {
  useLocale();
  const resources = useGovernance(space.id, "resources");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const [ownership, setOwnership] = useState("all");
  const [selected, setSelected] = useState<ResourceSummary | null>(null);
  const accessTrigger = useRef<HTMLButtonElement | null>(null);
  const kinds = Object.keys(resources.data?.counts ?? {});
  const items = (resources.data?.items ?? []).filter(
    (item) =>
      (!onlyKind || item.kind === onlyKind) &&
      (kind === "all" || item.kind === kind) &&
      (ownership === "all" || item.shared === (ownership === "received")) &&
      item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <GovernancePanel
        title={t("common:settings.section.resources")}
        description={t("common:settings.resourcesDescription")}
      >
        <GovernanceError error={resources.error} retry={() => void resources.refetch()} />
        <div className="flex flex-wrap gap-3">
          <div className="relative min-w-0 flex-1">
            <Search className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
            <Input
              aria-label={t("common:settings.searchResources")}
              placeholder={t("common:settings.searchResources")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          {!onlyKind && (
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger
                className="w-full sm:w-44"
                aria-label={t("common:settings.resourceType")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("common:settings.allTypes")}</SelectItem>
                {kinds.map((id) => (
                  <SelectItem key={id} value={id}>
                    {t(`common:settings.kind.${id}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={ownership} onValueChange={setOwnership}>
            <SelectTrigger
              className="w-full sm:w-44"
              aria-label={t("common:settings.resourceOwnership")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {["all", "owned", "received"].map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`common:settings.ownership.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {resources.isPending && <p role="status">{t("common:loading")}</p>}
        {resources.data && !items.length && (
          <p className="text-muted-foreground py-4 text-sm">{t("common:settings.noResources")}</p>
        )}
        <div className="divide-border flex min-w-0 flex-col divide-y rounded-md border">
          {items.map((resource) => (
            <div
              key={`${resource.kind}:${resource.id}:${resource.source_space_id ?? "owned"}`}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium break-words">{resource.name}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  <Badge variant="outline">{t(`common:settings.kind.${resource.kind}`)}</Badge>
                  <Badge variant="secondary">
                    {t(
                      resource.shared
                        ? "common:settings.ownership.received"
                        : "common:settings.ownership.owned",
                    )}
                  </Badge>
                  <Badge variant="outline">
                    {t(
                      resource.inherit
                        ? "common:settings.inheritedAccess"
                        : "common:settings.explicitAccess",
                    )}
                  </Badge>
                </div>
                <p className="text-muted-foreground mt-2 text-xs break-words">
                  {resource.permissions
                    .map((action) => t(`common:settings.action.${action}`))
                    .join(" · ") || t("common:settings.denied")}
                </p>
                {resource.shared && (
                  <p className="text-muted-foreground mt-2 text-xs">
                    {t("common:settings.sharedSourceHelp")}
                  </p>
                )}
              </div>
              {
                <Button
                  variant="outline"
                  size="sm"
                  onClick={(event) => {
                    accessTrigger.current = event.currentTarget;
                    setSelected(resource);
                  }}
                >
                  <Shield />
                  {t("common:settings.viewAccess")}
                </Button>
              }
            </div>
          ))}
        </div>
      </GovernancePanel>
      {selected && (
        <ResourceAccessDialog
          key={`${selected.kind}:${selected.id}`}
          space={space}
          resource={selected}
          onClose={() => setSelected(null)}
          onRestoreFocus={() => accessTrigger.current?.focus()}
        />
      )}
    </div>
  );
}


const CODED = new Set(["table", "collection", "model", "workflow", "connection"]);


function ReportCode({ id }: { id: string }) {
  const code = useReportIndex().byId?.get(id)?.code;
  return code ? <CodeValue code={code} /> : null;
}

export function ResourceAccessDialog({
  space,
  resource,
  onClose,
  onRestoreFocus,
}: {
  space: SpaceSummary;
  resource: PermissionResource;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const query = useResourceAccess(space.id, resource.kind, resource.id);
  const catalog = useGovernance(space.id, "permission-catalog");
  const accessDenied =
    query.error instanceof ApiError && [401, 403, 404].includes(query.error.status);
  const canManage =
    !accessDenied &&
    !resource.shared &&
    !space.archived &&
    !!query.data?.allowed_actions.includes("manage");
  const legacySubjects =
    canManage &&
    !!query.data &&
    !Object.prototype.hasOwnProperty.call(query.data, "grant_subjects");
  const members = useSpaceResource(space.id, "members", legacySubjects);
  const groups = useGovernance(space.id, "groups", legacySubjects);
  const memberOptions = legacySubjects
    ? (members.data ?? []).map((member) => ({
        id: member.user_id,
        name: member.display_name,
        code: member.code,
        email: member.email,
      }))
    : (query.data?.grant_subjects ?? [])
        .filter((subject) => subject.subject_type === "user")
        .map((subject) => ({ id: subject.subject_id, name: subject.name }));
  const groupOptions = legacySubjects
    ? (groups.data ?? []).map((group) => ({ id: group.id, name: group.name }))
    : (query.data?.grant_subjects ?? [])
        .filter((subject) => subject.subject_type === "group")
        .map((subject) => ({ id: subject.subject_id, name: subject.name }));
  const [inspectUser, setInspectUser] = useState("self");
  const [draftAccess, setDraftAccess] = useState<ResourceAccess | null>(null);
  const [editorGeneration, setEditorGeneration] = useState(0);
  const grantFormId = useId();
  const [saveBlocked, setSaveBlocked] = useState(true);


  useEffect(() => {
    if (query.data && canManage && !draftAccess) setDraftAccess(query.data);
  }, [query.data, canManage, draftAccess]);
  const replaceDraft = (access: ResourceAccess) => {
    setDraftAccess(access);
    setEditorGeneration((generation) => generation + 1);
  };
  const inspected = useResourceAccess(
    space.id,
    resource.kind,
    resource.id,
    canManage && inspectUser !== "self" ? inspectUser : undefined,
  );
  const effectivePermissions = (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">{t("common:settings.effectivePermissions")}</h3>
      {canManage && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="inspect-permissions">{t("common:settings.inspectMember")}</Label>
          <Select value={inspectUser} onValueChange={setInspectUser}>
            <SelectTrigger id="inspect-permissions">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="self">{t("common:settings.myAccess")}</SelectItem>
              {memberOptions.map((member) => (
                <SelectItem key={member.id} value={member.id}>
                  {member.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <GovernanceError error={inspected.error} />
      {inspected.data && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-xs">
              {t("common:settings.folderPermissions.actualAccess")}
            </span>
            <EffectiveAccessBadges actions={inspected.data.allowed_actions} />
          </div>
          <PermissionsExplanation explanation={inspected.data.explanation} />
        </>
      )}
    </div>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="bg-background flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col gap-0 overflow-hidden rounded-md border p-0 shadow-lg ring-0 sm:max-w-3xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-14 sm:px-6">
          <DialogTitle className="leading-6 break-words">{resource.name}</DialogTitle>
          <DialogDescription>{t("common:settings.resourceAccessDescription")}</DialogDescription>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="w-fit">
              {t(`common:settings.kind.${resource.kind}`)}
            </Badge>
            {resource.kind === "report" && <ReportCode id={resource.id} />}
            {CODED.has(resource.kind) && <CodeValue code={codeOfInstance(resource.id)} />}
          </div>
        </DialogHeader>
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute top-3 right-3"
          onClick={onClose}
          aria-label={t("common:close")}
        >
          <X />
        </Button>
        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
          <GovernanceError
            error={
              query.error ??
              catalog.error ??
              (legacySubjects ? (members.error ?? groups.error) : null)
            }
            retry={query.error ? () => void query.refetch() : undefined}
          />
          {query.isPending && <p role="status">{t("common:loading")}</p>}
          {query.data && !resource.shared && (
            <ResourceSwitches
              space={space}
              kind={resource.kind}
              resourceId={resource.id}
              access={query.data}
              canManage={canManage}
              onSaved={(saved) => {

                setDraftAccess((draft) => (draft ? { ...draft, revision: saved.revision } : draft));
                void query.refetch();
              }}
            />
          )}
          {query.data && canManage && draftAccess && (
            <ResourceGrantEditor
              key={editorGeneration}
              space={space}
              resource={resource}
              access={draftAccess}
              latestAccess={query.data}
              unavailable={!!query.error}
              formId={grantFormId}
              onSaveBlockedChange={setSaveBlocked}
              onSaved={replaceDraft}
              onReload={async () => {
                const latest = await query.refetch();
                if (!latest.error && latest.data) replaceDraft(latest.data);
              }}
              resourceActions={catalog.data?.resource_actions[resource.kind] ?? []}
              allResourceActions={[
                ...new Set(
                  FOLDER_RESOURCE_KINDS.flatMap(
                    (kind) => catalog.data?.resource_actions[kind] ?? [],
                  ),
                ),
              ]}
              members={memberOptions}
              groups={groupOptions}
              advancedDetails={
                <>
                  <InheritedGrantRules space={space} grants={query.data.inherited_grants ?? []} />
                  {effectivePermissions}
                </>
              }
            />
          )}
          {resource.kind === "model" && (
            <p className="text-muted-foreground text-xs">{t("common:settings.modelExportHelp")}</p>
          )}
          {query.data && !canManage && effectivePermissions}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t px-5 py-3 sm:px-6">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common:close")}
          </Button>
          {canManage && draftAccess && query.data && (
            <Button type="submit" form={grantFormId} disabled={saveBlocked || !!query.error}>
              {t("common:settings.saveAccess")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const folderText = (key: string) => t(`common:settings.folderPermissions.${key}`);
const grantScopes: GrantScope[] = ["self", "self_and_descendants", "descendants"];

export function EffectiveAccessBadges({ actions }: { actions: readonly string[] }) {
  useLocale();
  return effectiveAccessState(actions).map((state) => (
    <Badge key={state} variant={state === "noAccess" ? "outline" : "secondary"}>
      {folderText(state)}
    </Badge>
  ));
}

function InheritedGrantRules({
  space,
  grants,
}: {
  space: SpaceSummary;
  grants: NonNullable<ResourceAccess["inherited_grants"]>;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">{folderText("inheritedRules")}</h3>
      {!grants.length ? (
        <p className="text-muted-foreground text-xs">{folderText("noInheritedRules")}</p>
      ) : (
        <div className="divide-border divide-y rounded-md border">
          {grants.map((grant) => (
            <div
              key={`${grant.source_id}:${grantKey(grant)}`}
              data-access-rule="inherited"
              data-subject-id={grant.subject_id}
              data-scope={grant.apply_to ?? "self_and_descendants"}
              data-effect={grant.effect ?? "allow"}
              className="space-y-2 px-4 py-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium break-words">
                  {grant.subject_type === "user" ? (
                    <UserRef
                      id={grant.subject_id}
                      name={grant.subject_name}
                      space={space.id}
                      spacePerms={space.permissions}
                    />
                  ) : (
                    grant.subject_name || grant.subject_id
                  )}
                </span>
                <Badge variant="outline">
                  {t(`common:settings.subject.${grant.subject_type}`)}
                </Badge>
                <Badge variant={grant.effect === "deny" ? "destructive" : "secondary"}>
                  {folderText(`effect.${grant.effect ?? "allow"}`)}
                </Badge>
                <Badge variant="outline">
                  {folderText(`scope.${grant.apply_to ?? "self_and_descendants"}`)}
                </Badge>
              </div>
              <p className="text-muted-foreground text-xs break-words">
                {t("common:settings.folderPermissions.from", {
                  name: grant.source_name || folderText("parentUnavailable"),
                })}
              </p>
              <p className="text-muted-foreground text-xs break-words">
                {(grant.actions ?? [])
                  .map((action) => t(`common:settings.action.${action}`))
                  .join(" · ")}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ResourceGrantEditor({
  space,
  resource,
  access,
  latestAccess,
  unavailable,
  formId,
  onSaveBlockedChange,
  onSaved,
  onReload,
  resourceActions,
  allResourceActions,
  members,
  groups,
  advancedDetails,
}: {
  space: SpaceSummary;
  resource: PermissionResource;
  access: ResourceAccess;
  latestAccess: ResourceAccess;
  unavailable: boolean;
  formId: string;
  onSaveBlockedChange: (blocked: boolean) => void;
  onSaved: (access: ResourceAccess) => void;
  onReload: () => Promise<void>;
  resourceActions: ResourceAction[];
  allResourceActions: ResourceAction[];
  members: { id: string; name: string; code?: string; email?: string }[];
  groups: { id: string; name: string }[];
  advancedDetails: ReactNode;
}) {
  const write = useGovernanceWrite(space.id);
  const [inherit, setInherit] = useState(access.inherit);
  const [grants, setGrants] = useState<ScopedGrantDraft<ResourceAction>[]>(
    access.grants.map(normalizeGrant),
  );
  const [subjectType, setSubjectType] = useState<"user" | "group">("user");
  const [subjectId, setSubjectId] = useState("");
  const [effect, setEffect] = useState<GrantEffect>("allow");
  const [scope, setScope] = useState<GrantScope>(
    resource.kind === "folder" ? "self_and_descendants" : "self",
  );
  const [editingKey, setEditingKey] = useState<string | undefined>();
  const [actions, setActions] = useState<string[]>([]);
  const [reloading, setReloading] = useState(false);
  const [tab, setTab] = useState("people");
  const [peopleUnavailable, setPeopleUnavailable] = useState(true);
  const conflict =
    access.revision !== latestAccess.revision ||
    (write.error instanceof ApiError && write.error.status === 409);
  const submitBlocked =
    write.isPending || !!subjectId || conflict || reloading || unavailable || peopleUnavailable;
  useEffect(() => {
    onSaveBlockedChange(submitBlocked);
  }, [onSaveBlockedChange, submitBlocked]);
  const actionsFor = (selectedScope: GrantScope) =>
    resource.kind === "folder" && selectedScope !== "self" ? allResourceActions : resourceActions;
  const supported = actionsFor(scope);
  const limitsFor = (selectedScope: GrantScope) =>
    grantableForScope(
      selectedScope,
      latestAccess.grantable_actions_by_scope,
      latestAccess.grantable_actions,
      space.permissions.includes("space.manage")
        ? actionsFor(selectedScope)
        : latestAccess.allowed_actions,
    );
  const limits = limitsFor(scope);
  const grantable = supported.filter((action) => limits.includes(action));
  const canChangeRule = (grant: ScopedGrantDraft<ResourceAction>) =>
    grant.actions.every((action) => limitsFor(grant.apply_to).includes(action));
  const originalRule = editingKey
    ? grants.find((grant) => grantKey(grant) === editingKey)
    : undefined;
  const targetRule = grants.find(
    (grant) =>
      grant.subject_type === subjectType &&
      grant.subject_id === subjectId &&
      grant.effect === effect &&
      grant.apply_to === scope,
  );
  const canApply =
    actions.length > 0 &&
    actions.every((action) => grantable.includes(action as ResourceAction)) &&
    (!originalRule || canChangeRule(originalRule)) &&
    (!targetRule || canChangeRule(targetRule));
  const inheritanceActions = actionsFor("self_and_descendants");
  const canChangeInheritance =
    inheritanceActions.length > 0 &&
    inheritanceActions.every((action) => limitsFor("self_and_descendants").includes(action));
  const subjects = subjectType === "user" ? members : groups;
  const select = (type: "user" | "group", id: string, nextEffect = effect, nextScope = scope) => {
    setSubjectType(type);
    setSubjectId(id);
    setEffect(nextEffect);
    setScope(nextScope);
    setEditingKey(undefined);
    const existing = grants.find(
      (grant) =>
        grant.subject_type === type &&
        grant.subject_id === id &&
        grant.effect === nextEffect &&
        grant.apply_to === nextScope,
    );
    setActions(existing?.actions ?? []);
  };
  const edit = (grant: ScopedGrantDraft<ResourceAction>) => {
    setSubjectType(grant.subject_type);
    setSubjectId(grant.subject_id);
    setEffect(grant.effect);
    setScope(grant.apply_to);
    setEditingKey(grantKey(grant));
    setActions(grant.actions);
  };
  return (
    <form
      id={formId}
      className="flex flex-col gap-5"
      onSubmit={async (event) => {
        event.preventDefault();
        if (submitBlocked) return;
        try {
          const saved = await write.mutateAsync({
            method: "PUT",
            suffix: `resources/${resource.kind}/${encodeURIComponent(resource.id)}/access`,
            body: { expected_revision: access.revision, inherit, grants },
          });
          onSaved(saved as ResourceAccess);
          toast.success(t("common:settings.saved"));
        } catch {

        }
      }}
    >
      {conflict && (
        <Alert>
          <AlertDescription className="flex flex-col gap-3">
            <p>{t("common:settings.accessConflict")}</p>
            <p className="text-muted-foreground text-xs">{t("common:settings.reloadAccessHelp")}</p>
            <Button
              type="button"
              variant="outline"
              className="w-fit"
              disabled={reloading || write.isPending}
              onClick={async () => {
                setReloading(true);
                try {
                  await onReload();
                } finally {
                  setReloading(false);
                }
              }}
            >
              {t("common:settings.reloadAccess")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
        <TabsList variant="line" className="w-full justify-start border-b">
          <TabsTrigger value="people">{t("common:resourcePeople.tab")}</TabsTrigger>
          <TabsTrigger value="advanced">{t("common:resourcePeople.advancedTab")}</TabsTrigger>
        </TabsList>
        <TabsContent value="people" forceMount hidden={tab !== "people"}>
          <ResourcePeoplePanel
            space={space}
            resource={resource}
            draftGrants={grants}
            savedGrants={access.grants}
            onDraftChange={setGrants}
            resourceActions={resourceActions}
            allResourceActions={allResourceActions}
            grantableByScope={{
              self: limitsFor("self"),
              self_and_descendants: limitsFor("self_and_descendants"),
              descendants: limitsFor("descendants"),
            }}
            blocked={submitBlocked}
            onReadBlockedChange={setPeopleUnavailable}
          />
        </TabsContent>
        <TabsContent
          value="advanced"
          forceMount
          hidden={tab !== "advanced"}
          className="flex flex-col gap-5 data-[state=inactive]:hidden"
        >
          <div className="space-y-3 rounded-md border p-4">
            <Label className="flex items-start gap-3 font-normal">
              <Checkbox
                checked={inherit}
                disabled={!canChangeInheritance}
                onCheckedChange={(value) => setInherit(value === true)}
              />
              <span className="min-w-0">
                <span className="font-medium">{folderText("inheritParent")}</span>
                <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                  {folderText("inheritParentHelp")}
                </span>
              </span>
            </Label>
            {!inherit && (
              <p className="text-muted-foreground text-xs leading-relaxed">
                {folderText("inheritStoppedHelp")}
              </p>
            )}
            {!canChangeInheritance && (
              <p className="text-muted-foreground text-xs leading-relaxed">
                {folderText("inheritRestrictedHelp")}
              </p>
            )}
          </div>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">{folderText("directRules")}</h3>
            {!!grants.length && (
              <div className="divide-border divide-y rounded-md border">
                {grants.map((grant) => (
                  <div
                    key={grantKey(grant)}
                    data-access-rule="direct"
                    data-subject-id={grant.subject_id}
                    data-scope={grant.apply_to}
                    data-effect={grant.effect}
                    className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium break-words">
                          {grant.subject_type === "user" ? (
                            <UserRef
                              id={grant.subject_id}
                              name={
                                members.find((subject) => subject.id === grant.subject_id)?.name
                              }
                              space={space.id}
                              spacePerms={space.permissions}
                            />
                          ) : (
                            (groups.find((subject) => subject.id === grant.subject_id)?.name ??
                            grant.subject_id)
                          )}
                        </span>
                        <Badge variant="outline">
                          {t(`common:settings.subject.${grant.subject_type}`)}
                        </Badge>
                        <Badge variant={grant.effect === "deny" ? "destructive" : "secondary"}>
                          {folderText(`effect.${grant.effect}`)}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground text-xs break-words">
                        {folderText("scopeLabel")} ·{" "}
                        {folderText(
                          `scope.${resource.kind === "folder" ? grant.apply_to : "resource"}`,
                        )}
                      </p>
                      <p className="text-muted-foreground text-xs break-words">
                        {folderText("rulePermission")} ·{" "}
                        {grant.effect === "allow"
                          ? `${folderText(`preset.${permissionPreset(grant.actions, actionsFor(grant.apply_to))}`)} · `
                          : ""}
                        {grant.actions
                          .map((action) => t(`common:settings.action.${action}`))
                          .join(" · ")}
                      </p>
                      {!canChangeRule(grant) && (
                        <p className="text-muted-foreground text-xs leading-relaxed">
                          {folderText("protectedRuleHelp")}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canChangeRule(grant)}
                        onClick={() => edit(grant)}
                      >
                        {t("common:edit")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={!canChangeRule(grant)}
                        onClick={() => setGrants(revokeScopedGrant(grants, grantKey(grant)))}
                      >
                        {t("common:settings.revoke")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-4 rounded-md border p-4">
              <div className="flex flex-wrap gap-3">
                <Select
                  value={subjectType}
                  onValueChange={(value) => select(value as "user" | "group", "")}
                >
                  <SelectTrigger
                    className="w-full sm:w-36"
                    aria-label={t("common:settings.subjectType")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="user">{t("common:settings.subject.user")}</SelectItem>
                    <SelectItem value="group">{t("common:settings.subject.group")}</SelectItem>
                  </SelectContent>
                </Select>
                {subjectType === "user" ? (
                  <UserPicker
                    className="min-w-0 flex-1"
                    aria-label={t("common:settings.selectSubject")}
                    placeholder={t("common:settings.selectSubject")}
                    value={subjectId}
                    people={members.map(fromOption)}
                    onChange={(id) => select("user", id)}
                  />
                ) : (
                  <Select value={subjectId} onValueChange={(id) => select(subjectType, id)}>
                    <SelectTrigger
                      className="min-w-0 flex-1"
                      aria-label={t("common:settings.selectSubject")}
                    >
                      <SelectValue placeholder={t("common:settings.selectSubject")} />
                    </SelectTrigger>
                    <SelectContent>
                      {subjects.map((subject) => (
                        <SelectItem key={subject.id} value={subject.id}>
                          {subject.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>{folderText("effectLabel")}</Label>
                  <Select
                    value={effect}
                    onValueChange={(value) => {
                      setEffect(value as GrantEffect);
                      setActions([]);
                    }}
                  >
                    <SelectTrigger aria-label={folderText("effectLabel")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="allow">{folderText("effect.allow")}</SelectItem>
                      <SelectItem value="deny">{folderText("effect.deny")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {resource.kind === "folder" && (
                  <div className="space-y-2">
                    <Label>{folderText("scopeLabel")}</Label>
                    <Select
                      value={scope}
                      onValueChange={(value) => {
                        setScope(value as GrantScope);
                        setActions((current) =>
                          current.filter(
                            (action) =>
                              actionsFor(value as GrantScope).includes(action as ResourceAction) &&
                              limitsFor(value as GrantScope).includes(action as ResourceAction),
                          ),
                        );
                      }}
                    >
                      <SelectTrigger aria-label={folderText("scopeLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {grantScopes.map((value) => (
                          <SelectItem key={value} value={value}>
                            {folderText(`scope.${value}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              {effect === "deny" && (
                <p className="text-destructive text-xs leading-relaxed">{folderText("denyHelp")}</p>
              )}
              {subjectId && (
                <>
                  {effect === "allow" && (
                    <div className="space-y-2">
                      <Label>{folderText("presetLabel")}</Label>
                      <Select
                        value={permissionPreset(actions, grantable)}
                        onValueChange={(value) => {
                          if (value !== "custom")
                            setActions(presetActions(value as AccessPreset, grantable));
                        }}
                      >
                        <SelectTrigger aria-label={folderText("presetLabel")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(["readonly", "editable", "deletable", "full", "custom"] as const).map(
                            (value) => (
                              <SelectItem key={value} value={value}>
                                {folderText(`preset.${value}`)}
                              </SelectItem>
                            ),
                          )}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className="space-y-2">
                    <h4 className="text-xs font-medium">{folderText("permissionMatrix")}</h4>
                    <SelectionChecks
                      options={supported.map((action) => ({
                        id: action,
                        label: t(`common:settings.action.${action}`),
                        disabled: !grantable.includes(action),
                        detail: latestAccess.platform_required_actions.includes(action)
                          ? t("common:settings.platformGate")
                          : undefined,
                      }))}
                      selected={actions}
                      onChange={setActions}
                    />
                  </div>
                  {!grantable.length && (
                    <p className="text-muted-foreground text-xs">
                      {folderText("unsupportedScopeHelp")}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!canApply}
                      onClick={() => {
                        setGrants(
                          upsertScopedGrant(
                            grants,
                            {
                              subject_type: subjectType,
                              subject_id: subjectId,
                              effect,
                              apply_to: scope,
                              actions: actions as ResourceAction[],
                            },
                            supported,
                            editingKey,
                          ),
                        );
                        setSubjectId("");
                        setActions([]);
                        setEditingKey(undefined);
                      }}
                    >
                      {t("common:settings.applyGrant")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setSubjectId("");
                        setActions([]);
                        setEditingKey(undefined);
                      }}
                    >
                      {t("common:cancel")}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </section>
          <p className="text-muted-foreground text-xs">{t("common:settings.grantScopeHelp")}</p>
          {advancedDetails}
        </TabsContent>
      </Tabs>
      <GovernanceError error={write.error} />
    </form>
  );
}
