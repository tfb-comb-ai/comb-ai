"use client";

import { useRef, useState, type ReactNode } from "react";
import { Network, Pencil, RefreshCw, X } from "lucide-react";
import { Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { UserPicker } from "@/components/user-picker";
import { UserRef } from "@/components/user-ref";
import { GroupDataScope } from "./data-access-groups";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useGovernance, useGovernanceWrite } from "@/lib/authorization-hooks";
import { useSpaceResource } from "@/lib/space-hooks";
import { groupMemberStatus, type GroupMemberStatus } from "@/lib/group-member-status";
import { ApiError } from "@/lib/api";
import { ee } from "@/lib/ee";
import {
  canReadSpaceRoster,
  canModifyRole,
  roleMemberAssignments,
  type RoleMemberAssignment,
} from "@/lib/space-role-assignments";
import type { SpaceSummary, SpaceRole, SpaceGroup, SpaceMemberOut } from "@/lib/contracts.gen";
import { t as assistantText } from "@/lib/assistant/text";
import { isPresetRole, roleDisplayDescription, roleDisplayName } from "@/lib/preset-roles";
import {
  GovernancePanel,
  GovernanceError,
  SelectionChecks,
  capabilityLabel,
} from "./governance-shared";

const emptyRole = { id: "", name: "", description: "", actions: [] as string[], revision: 0 };
const emptyGroup = {
  id: "",
  name: "",
  description: "",
  role_ids: [] as string[],
  member_ids: [] as string[],
  revision: 0,
  directory_group: null,
  synced_member_ids: [] as string[],
};


function manualDraft(group: SpaceGroup): SpaceGroup {
  const synced = new Set(group.synced_member_ids ?? []);
  return {
    ...group,
    role_ids: [...group.role_ids],
    member_ids: group.member_ids.filter((id) => !synced.has(id)),
  };
}

const MEMBER_STATUS_TEXT: Record<GroupMemberStatus, string> = {
  member: "host:m_d0251bcc1957",
  synced: "host:m_deda22bdeca8",
  joining: "host:m_409e09336f8b",
  leaving: "host:m_10889984ce03",
};


function MemberStatusTag({ status }: { status: GroupMemberStatus | null }) {
  if (!status) return null;
  return (
    <Badge
      variant={
        status === "leaving" ? "destructive" : status === "joining" ? "default" : "secondary"
      }
      className="ml-auto shrink-0"
      data-member-status={status}
    >
      {t(MEMBER_STATUS_TEXT[status])}
    </Badge>
  );
}

function GovernanceNotice({ children }: { children: ReactNode }) {
  return (
    <Alert>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}


function GovernanceEditor({
  open,
  title,
  description,
  formId,
  children,
  blocked,
  pending,
  onClose,
  trigger,
}: {
  open: boolean;
  title: string;
  description: string;
  formId: string;
  children: ReactNode;
  blocked: boolean;
  pending: boolean;
  onClose: () => void;
  trigger: { current: HTMLButtonElement | null };
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[min(90dvh,900px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (trigger.current?.isConnected) trigger.current.focus();
        }}
      >
        <DialogHeader className="shrink-0 border-b p-5 pr-12">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div data-governance-editor-body className="min-h-0 flex-1 overflow-y-auto p-5">
          {children}
        </div>
        <DialogFooter className="m-0 shrink-0 rounded-none px-5">
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            {t("common:cancel")}
          </Button>
          <Button type="submit" form={formId} disabled={blocked}>
            {t("common:save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AssignedRoleMembers({
  assignments,
  space,
}: {
  assignments: RoleMemberAssignment[];
  space?: SpaceSummary;
}) {
  return (
    <div className="mt-3 flex flex-col gap-2" data-role-member-list>
      <p className="text-muted-foreground text-xs font-medium">
        {t("common:settings.roleMembers")}
      </p>
      {assignments.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t("common:settings.roleNoMembers")}</p>
      ) : (
        assignments.map((member) => (
          <div
            key={member.user_id}
            data-role-person={member.user_id}
            className="flex flex-wrap items-center gap-1.5 text-xs"
          >
            <span className="font-medium break-words">
              <UserRef
                id={member.user_id}
                name={member.display_name}
                space={space?.id}
                spacePerms={space?.permissions}
              />
            </span>
            {member.direct && (
              <Badge variant="secondary" data-role-assignment="direct">
                {t("common:settings.roleDirectAssignment")}
              </Badge>
            )}
            {member.groups.map((group) => (
              <Badge
                key={group.id}
                variant="outline"
                data-role-assignment="group"
                data-group-id={group.id}
              >
                {t("common:settings.roleGroupAssignment", { name: group.name })}
              </Badge>
            ))}
          </div>
        ))
      )}
    </div>
  );
}

export function GroupMemberNames({
  group,
  members,
  space,
}: {
  group: SpaceGroup;
  members: SpaceMemberOut[];
  space?: SpaceSummary;
}) {
  return (
    <div
      className="mt-3 flex flex-wrap gap-1.5"
      data-group-member-list
      aria-label={t("common:settings.groupMembers")}
    >
      {group.member_ids.map((id) => (
        <Badge
          key={id}
          variant="secondary"
          data-group-person={id}
          data-synced={group.synced_member_ids?.includes(id) ? "true" : undefined}
          title={group.synced_member_ids?.includes(id) ? t("host:m_338058c5a2d4") : undefined}
          className="max-w-full break-words whitespace-normal"
        >
          {group.synced_member_ids?.includes(id) && <Network className="size-3" />}
          <UserRef
            id={id}
            name={members.find((member) => member.user_id === id)?.display_name}
            space={space?.id}
            spacePerms={space?.permissions}
          />
        </Badge>
      ))}
    </div>
  );
}

export function SpaceRoles({ space }: { space: SpaceSummary }) {
  return <SpaceRolesContent key={space.id} space={space} />;
}

function SpaceRolesContent({ space }: { space: SpaceSummary }) {
  useLocale();
  const roles = useGovernance(space.id, "roles");
  const groups = useGovernance(space.id, "groups");
  const catalog = useGovernance(space.id, "permission-catalog");
  const canReadRoster = canReadSpaceRoster(space.permissions);
  const members = useSpaceResource(space.id, "members", canReadRoster);
  const write = useGovernanceWrite(space.id);
  const [draft, setDraft] = useState<SpaceRole | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const canEdit = !space.archived && space.permissions.includes("roles.manage");
  const unavailable = roles.isError || catalog.isError || roles.isPending || catalog.isPending;
  const currentRole = draft?.id ? roles.data?.find((role) => role.id === draft.id) : undefined;
  const conflict =
    (!!draft?.id && (!currentRole || currentRole.revision !== draft.revision)) ||
    (write.error instanceof ApiError && write.error.status === 409);
  const protectedRole =
    !!draft?.id && !canModifyRole(space.permissions, currentRole?.actions ?? draft.actions);
  const blocked =
    !draft?.name.trim() || write.isPending || !canEdit || unavailable || conflict || protectedRole;
  const modules = [
    ...new Set(catalog.data?.capabilities.map((capability) => capability.module) ?? []),
  ];
  const open = (button: HTMLButtonElement, role?: SpaceRole) => {
    trigger.current = button;
    write.reset();
    setDraft(role ? { ...role, actions: [...role.actions] } : { ...emptyRole, actions: [] });
  };
  const reload = async () => {
    const refreshed = await roles.refetch();
    if (refreshed.error) return;
    const current = refreshed.data?.find((role) => role.id === draft?.id);
    if (current) setDraft({ ...current, actions: [...current.actions] });
    else if (draft?.id) setDraft(null);
    write.reset();
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <GovernancePanel
        title={t("common:settings.section.roles")}
        description={t("common:settings.rolesDescription")}
      >
        <GovernanceError
          error={roles.error ?? catalog.error ?? groups.error ?? members.error ?? write.error}
        />
        <Button
          className="w-fit"
          disabled={!canEdit || unavailable || write.isPending}
          onClick={(event) => open(event.currentTarget)}
        >
          <Plus />
          {t("common:settings.createRole")}
        </Button>
        {!canEdit && (
          <GovernanceNotice>
            {t(
              space.archived
                ? "common:settings.archivedHelp"
                : "common:settings.rolesManageRequired",
            )}
          </GovernanceNotice>
        )}
        {roles.isPending && <p role="status">{t("common:loading")}</p>}
        {roles.data?.length === 0 && (
          <p className="text-muted-foreground text-sm">{t("common:settings.noRoles")}</p>
        )}
        {roles.data?.map((role) => {
          const editable =
            canEdit && canModifyRole(space.permissions, role.actions) && !unavailable;
          return (
            <div
              key={role.id}
              data-space-role={role.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-4"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">
                  {roleDisplayName(role)}
                  {isPresetRole(role) && (
                    <Badge variant="secondary" className="ml-2" data-slot="preset-role-badge">
                      {assistantText.presetBadge()}
                    </Badge>
                  )}
                </p>
                {role.description && (
                  <p className="text-muted-foreground mt-1 text-sm break-words">
                    {roleDisplayDescription(role)}
                  </p>
                )}
                <p className="text-muted-foreground mt-2 text-xs">
                  {t("common:settings.capabilityCount", { count: role.actions.length })}
                </p>
                {!canReadRoster || members.isError || groups.isError ? (
                  <p className="text-muted-foreground mt-3 text-xs">
                    {t("common:settings.rosterRestricted")}
                  </p>
                ) : members.isPending || groups.isPending ? (
                  <p role="status" className="text-muted-foreground mt-3 text-xs">
                    {t("common:loading")}
                  </p>
                ) : (
                  <AssignedRoleMembers
                    space={space}
                    assignments={roleMemberAssignments(
                      role.id,
                      members.data ?? [],
                      groups.data ?? [],
                    )}
                  />
                )}
                {canEdit && !canModifyRole(space.permissions, role.actions) && (
                  <p className="text-muted-foreground mt-3 text-xs">
                    {t("common:settings.roleProtected")}
                  </p>
                )}
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!editable || write.isPending}
                    onClick={(event) => open(event.currentTarget, role)}
                  >
                    <Pencil />
                    {t("common:edit")}
                  </Button>
                  {!isPresetRole(role) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("common:settings.deleteNamed", { name: role.name })}
                      disabled={!editable || write.isPending}
                      onClick={async () => {
                        if (
                          !window.confirm(
                            t("common:settings.deleteRoleConfirm", { name: role.name }),
                          )
                        )
                          return;
                        try {
                          await write.mutateAsync({
                            method: "DELETE",
                            suffix: `roles/${encodeURIComponent(role.id)}`,
                          });
                          if (draft?.id === role.id) setDraft(null);
                          toast.success(t("common:settings.saved"));
                        } catch {

                        }
                      }}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </GovernancePanel>
      <GovernanceEditor
        open={!!draft}
        title={t(draft?.id ? "common:settings.editRole" : "common:settings.createRole")}
        description={t("common:settings.roleScopeHelp")}
        formId="space-role-editor"
        blocked={blocked}
        pending={write.isPending}
        onClose={() => setDraft(null)}
        trigger={trigger}
      >
        {draft && (
          <form
            id="space-role-editor"
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (blocked) return;
              try {
                await write.mutateAsync({
                  method: draft.id ? "PUT" : "POST",
                  suffix: draft.id ? `roles/${encodeURIComponent(draft.id)}` : "roles",
                  body: {
                    name: draft.name.trim(),
                    description: draft.description,
                    actions: draft.actions,
                    expected_revision: draft.revision,
                  },
                });
                setDraft(null);
                toast.success(t("common:settings.saved"));
              } catch {

              }
            }}
          >
            {!canEdit && (
              <GovernanceNotice>
                {t(
                  space.archived
                    ? "common:settings.archivedHelp"
                    : "common:settings.rolesManageRequired",
                )}
              </GovernanceNotice>
            )}
            {unavailable && (
              <GovernanceNotice>{t("common:settings.governanceUnavailable")}</GovernanceNotice>
            )}
            {protectedRole && (
              <GovernanceNotice>{t("common:settings.roleProtected")}</GovernanceNotice>
            )}
            {conflict && (
              <GovernanceNotice>
                <span>{t("common:settings.governanceChanged")}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  disabled={write.isPending || roles.isFetching}
                  onClick={reload}
                >
                  {t("common:settings.reloadAccess")}
                </Button>
              </GovernanceNotice>
            )}
            {isPresetRole(draft) && (
              <GovernanceNotice>{assistantText.presetRoleHint()}</GovernanceNotice>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="role-name">{t("common:settings.name")}</Label>
              <Input
                id="role-name"
                required
                maxLength={200}
                value={isPresetRole(draft) ? roleDisplayName(draft) : draft.name}
                disabled={!canEdit || write.isPending || isPresetRole(draft)}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="role-description">{t("common:settings.description")}</Label>
              <Textarea
                id="role-description"
                maxLength={1000}
                value={draft.description}
                disabled={!canEdit || write.isPending}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-2">
              {modules.map((module) => {
                const entries = catalog.data!.capabilities.filter(
                  (capability) => capability.module === module,
                );
                return (
                  <details key={module} className="rounded-md border p-3">
                    <summary className="cursor-pointer text-sm font-medium">
                      {t(`common:settings.module.${module}`)}
                      <Badge variant="outline" className="ml-2">
                        {
                          entries.filter((capability) => draft.actions.includes(capability.id))
                            .length
                        }{" "}
                        / {entries.length}
                      </Badge>
                    </summary>
                    <div className="mt-3">
                      <SelectionChecks
                        options={entries.map((capability) => ({
                          id: capability.id,
                          label: capabilityLabel(capability.id),
                          disabled: !space.permissions.includes(capability.id),
                          detail:
                            capability.id === "models.export"
                              ? t("common:settings.modelExportHelp")
                              : capability.platform_required
                                ? t("common:settings.platformGate")
                                : undefined,
                        }))}
                        selected={draft.actions}
                        disabled={
                          !canEdit || write.isPending || protectedRole || unavailable || conflict
                        }
                        onChange={(actions) => setDraft({ ...draft, actions })}
                      />
                    </div>
                  </details>
                );
              })}
            </div>
            <GovernanceError error={roles.error ?? catalog.error ?? write.error} />
          </form>
        )}
      </GovernanceEditor>
    </div>
  );
}

export function SpaceGroups({ space }: { space: SpaceSummary }) {
  return <SpaceGroupsContent key={space.id} space={space} />;
}

function SpaceGroupsContent({ space }: { space: SpaceSummary }) {
  useLocale();
  const { directorySync } = ee;

  const canLink = (directorySync?.useCanAdd ?? (() => false))();
  const groups = useGovernance(space.id, "groups");
  const roles = useGovernance(space.id, "roles");
  const canReadRoster = canReadSpaceRoster(space.permissions);
  const members = useSpaceResource(space.id, "members", canReadRoster);
  const write = useGovernanceWrite(space.id);
  const [draft, setDraft] = useState<SpaceGroup | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const canEdit = !space.archived && space.permissions.includes("groups.manage");
  const unavailable =
    groups.isError ||
    roles.isError ||
    members.isError ||
    groups.isPending ||
    roles.isPending ||
    (canReadRoster && members.isPending);
  const currentGroup = draft?.id ? groups.data?.find((group) => group.id === draft.id) : undefined;
  const conflict =
    (!!draft?.id && (!currentGroup || currentGroup.revision !== draft.revision)) ||
    (write.error instanceof ApiError && write.error.status === 409);
  const roleIds = new Set([...(draft?.role_ids ?? []), ...(currentGroup?.role_ids ?? [])]);
  const protectedGroup = [...roleIds].some((id) => {
    const role = roles.data?.find((item) => item.id === id);
    return !role || role.actions.some((action) => !space.permissions.includes(action));
  });
  const blocked =
    !draft?.name.trim() || write.isPending || !canEdit || unavailable || conflict || protectedGroup;
  const canModifyGroup = (group: SpaceGroup) =>
    group.role_ids.every((id) => {
      const role = roles.data?.find((item) => item.id === id);
      return !!role && role.actions.every((action) => space.permissions.includes(action));
    });
  const open = (button: HTMLButtonElement, group?: SpaceGroup) => {
    trigger.current = button;
    write.reset();
    setDraft(group ? manualDraft(group) : { ...emptyGroup, role_ids: [], member_ids: [] });
  };
  const reload = async () => {
    const refreshed = await groups.refetch();
    if (refreshed.error) return;
    const current = refreshed.data?.find((group) => group.id === draft?.id);
    if (current) setDraft(manualDraft(current));
    else if (draft?.id) setDraft(null);
    write.reset();
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <GovernancePanel
        title={t("common:settings.section.groups")}
        description={t("common:settings.groupsDescription")}
      >
        <GovernanceError error={groups.error ?? roles.error ?? members.error ?? write.error} />
        <Button
          className="w-fit"
          disabled={!canEdit || unavailable || write.isPending}
          onClick={(event) => open(event.currentTarget)}
        >
          <Plus />
          {t("common:settings.createGroup")}
        </Button>
        {!canEdit && (
          <GovernanceNotice>
            {t(
              space.archived
                ? "common:settings.archivedHelp"
                : "common:settings.groupsManageRequired",
            )}
          </GovernanceNotice>
        )}
        {groups.isPending && <p role="status">{t("common:loading")}</p>}
        {groups.data?.length === 0 && (
          <p className="text-muted-foreground text-sm">{t("common:settings.noGroups")}</p>
        )}
        {groups.data?.map((group) => {
          const editable = canEdit && !unavailable && canModifyGroup(group);
          return (
            <div
              key={group.id}
              data-space-group={group.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-4"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">{group.name}</p>
                {group.description && (
                  <p className="text-muted-foreground mt-1 text-sm break-words">
                    {group.description}
                  </p>
                )}
                <p className="text-muted-foreground mt-2 text-xs">
                  {t("common:settings.memberCount", { count: group.member_ids.length })}
                </p>
                {group.directory_group && (
                  <div className="mt-2 flex flex-wrap items-center gap-2" data-group-sso>
                    <Badge variant="default">
                      <Network className="size-3" />
                      {group.directory_group.name}
                    </Badge>
                    {canEdit && ee.directorySync && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!editable || write.isPending}
                        onClick={async () => {
                          try {
                            await write.mutateAsync({
                              method: "POST",
                              suffix: `groups/${encodeURIComponent(group.id)}/directory-sync`,
                            });
                            toast.success(t("common:settings.saved"));
                          } catch {

                          }
                        }}
                      >
                        <RefreshCw />
                        {t("host:m_36e7a43a1c67")}
                      </Button>
                    )}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap gap-1">
                  {group.role_ids.map((id) => (
                    <Badge
                      key={id}
                      variant="outline"
                      className="max-w-full break-words whitespace-normal"
                    >
                      {roles.data?.find((role) => role.id === id)?.name ?? id}
                    </Badge>
                  ))}
                </div>
                {!canReadRoster || members.isError ? (
                  <p className="text-muted-foreground mt-3 text-xs">
                    {t("common:settings.rosterRestricted")}
                  </p>
                ) : members.isPending ? (
                  <p role="status" className="text-muted-foreground mt-3 text-xs">
                    {t("common:loading")}
                  </p>
                ) : (
                  <GroupMemberNames group={group} members={members.data ?? []} space={space} />
                )}
                <GroupDataScope group={group} space={space} />
                {canEdit && !canModifyGroup(group) && (
                  <p className="text-muted-foreground mt-3 text-xs">
                    {t("common:settings.roleProtected")}
                  </p>
                )}
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!editable || write.isPending}
                    onClick={(event) => open(event.currentTarget, group)}
                  >
                    <Pencil />
                    {t("common:edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("common:settings.deleteNamed", { name: group.name })}
                    disabled={!editable || write.isPending}
                    onClick={async () => {
                      if (
                        !window.confirm(
                          t("common:settings.deleteGroupConfirm", { name: group.name }),
                        )
                      )
                        return;
                      try {
                        await write.mutateAsync({
                          method: "DELETE",
                          suffix: `groups/${encodeURIComponent(group.id)}`,
                        });
                        if (draft?.id === group.id) setDraft(null);
                        toast.success(t("common:settings.saved"));
                      } catch {

                      }
                    }}
                  >
                    <Trash2 />
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </GovernancePanel>
      <GovernanceEditor
        open={!!draft}
        title={t(draft?.id ? "common:settings.editGroup" : "common:settings.createGroup")}
        description={t("common:settings.groupsDescription")}
        formId="space-group-editor"
        blocked={blocked}
        pending={write.isPending}
        onClose={() => setDraft(null)}
        trigger={trigger}
      >
        {draft && (
          <form
            id="space-group-editor"
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (blocked) return;
              try {
                await write.mutateAsync({
                  method: draft.id ? "PUT" : "POST",
                  suffix: draft.id ? `groups/${encodeURIComponent(draft.id)}` : "groups",
                  body: {
                    name: draft.name.trim(),
                    description: draft.description,
                    role_ids: draft.role_ids,
                    member_ids: draft.member_ids,
                    expected_revision: draft.revision,
                    directory_group_id: draft.directory_group?.id ?? null,
                  },
                });
                setDraft(null);
                toast.success(t("common:settings.saved"));
              } catch {

              }
            }}
          >
            {!canEdit && (
              <GovernanceNotice>
                {t(
                  space.archived
                    ? "common:settings.archivedHelp"
                    : "common:settings.groupsManageRequired",
                )}
              </GovernanceNotice>
            )}
            {unavailable && (
              <GovernanceNotice>{t("common:settings.governanceUnavailable")}</GovernanceNotice>
            )}
            {protectedGroup && (
              <GovernanceNotice>{t("common:settings.roleProtected")}</GovernanceNotice>
            )}
            {conflict && (
              <GovernanceNotice>
                <span>{t("common:settings.governanceChanged")}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  disabled={write.isPending || groups.isFetching}
                  onClick={reload}
                >
                  {t("common:settings.reloadAccess")}
                </Button>
              </GovernanceNotice>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="group-name">{t("common:settings.name")}</Label>
              <Input
                id="group-name"
                required
                maxLength={200}
                value={draft.name}
                disabled={!canEdit || write.isPending}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="group-description">{t("common:settings.description")}</Label>
              <Textarea
                id="group-description"
                maxLength={1000}
                value={draft.description}
                disabled={!canEdit || write.isPending}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">{t("common:settings.section.roles")}</h3>
              <SelectionChecks
                options={(roles.data ?? []).map((role) => ({
                  id: role.id,
                  label: role.name,
                  disabled: role.actions.some((action) => !space.permissions.includes(action)),
                }))}
                selected={draft.role_ids}
                disabled={!canEdit || write.isPending || unavailable || conflict || protectedGroup}
                onChange={(role_ids) => setDraft({ ...draft, role_ids })}
              />
            </div>
            {(canLink || draft.directory_group || currentGroup?.directory_group) && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">{t("host:m_418a8011b8eb")}</h3>
                {directorySync ? (
                  <directorySync.GroupPicker
                    spaceId={space.id}
                    value={draft.directory_group ?? null}
                    disabled={
                      !canEdit || write.isPending || unavailable || conflict || protectedGroup
                    }
                    onChange={(directory_group) => setDraft({ ...draft, directory_group })}
                  />
                ) : (

                  draft.directory_group && (
                    <div className="flex items-center gap-2" data-group-sso-readonly>
                      <Badge variant="default">
                        <Network className="size-3" />
                        {draft.directory_group.name}
                      </Badge>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("host:m_ee1e2f61dd42")}
                        disabled={
                          !canEdit || write.isPending || unavailable || conflict || protectedGroup
                        }
                        onClick={() => setDraft({ ...draft, directory_group: null })}
                      >
                        <X />
                      </Button>
                    </div>
                  )
                )}
                {canLink && (
                  <p className="text-muted-foreground text-xs">{t("host:m_b18fc0c68df1")}</p>
                )}
                {draft.directory_group &&
                  draft.directory_group.id === currentGroup?.directory_group?.id &&
                  !!currentGroup?.synced_member_ids?.length && (
                    <div className="flex flex-wrap gap-1.5" data-group-synced-members>
                      {currentGroup.synced_member_ids.map((id) => (
                        <Badge key={id} variant="secondary" title={t("host:m_338058c5a2d4")}>
                          <Network className="size-3" />
                          <UserRef
                            id={id}
                            name={members.data?.find((m) => m.user_id === id)?.display_name}
                            space={space.id}
                            spacePerms={space.permissions}
                          />
                        </Badge>
                      ))}
                    </div>
                  )}
              </div>
            )}
            <div>
              <h3 className="mb-2 text-sm font-semibold">
                {draft.directory_group
                  ? t("host:m_0f0ce2e37ce2")
                  : t("common:settings.section.members")}
              </h3>
              <UserPicker
                multiple
                people={members.data ?? []}
                exclude={[space.owner_id]}
                value={draft.member_ids}
                optionTag={(id) => (
                  <MemberStatusTag status={groupMemberStatus(id, draft.member_ids, currentGroup)} />
                )}
                disabled={!canEdit || write.isPending || unavailable || conflict || protectedGroup}
                onChange={(member_ids) => setDraft({ ...draft, member_ids })}
              />
            </div>
            <GovernanceError error={groups.error ?? roles.error ?? members.error ?? write.error} />
          </form>
        )}
      </GovernanceEditor>
    </div>
  );
}
