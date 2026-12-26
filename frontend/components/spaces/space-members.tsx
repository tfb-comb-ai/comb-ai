"use client";

import { useRef, useState } from "react";
import { UserPlus, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PersonLabel, UserPicker } from "@/components/user-picker";
import { useGovernance } from "@/lib/authorization-hooks";
import { useSpacePeopleSearch, useSpaceResource, useSpaceWrite } from "@/lib/space-hooks";
import { ee, type SpaceDirectoryAccess } from "@/lib/ee";
import { MEMBER_ACTIONS } from "@/lib/space-selection";
import { canReadSpaceRoster } from "@/lib/space-role-assignments";
import type {
  SpaceSummary,
  SpaceMemberOut,
  SpaceMembersAdded,
  SsoGroupRef,
} from "@/lib/contracts.gen";
import { batchPeople, directoryPerson, splitDirectoryPicks } from "@/lib/member-batch";
import type { PickerPerson } from "@/components/user-picker";
import {
  GovernancePanel,
  GovernanceError,
  SelectionChecks,
  capabilityLabel,
} from "./governance-shared";

import { MemberPermissionDialog } from "./member-permission-dialog";

type Outcome = {
  added: number;
  provisioned: number;
  existing: string[];
  not_found: string[];
  ambiguous: string[];
  without_account: number;
};


const outcomeOf = (raw: SpaceMembersAdded): Outcome => ({
  added: raw.added.length,
  provisioned: raw.provisioned?.length ?? 0,
  existing: raw.existing ?? [],
  not_found: raw.not_found ?? [],
  ambiguous: raw.ambiguous ?? [],
  without_account: raw.without_account ?? 0,
});


const NO_DIRECTORY = {
  entra: false,
  feishu: [],
  searchKey: [],
  search: () => Promise.resolve([]),
  lookup: () => Promise.reject(new Error()),
} satisfies SpaceDirectoryAccess;

export function SpaceMembers({ space }: { space: SpaceSummary }) {
  useLocale();
  const { directorySync } = ee;
  const useDirectory = directorySync?.useSpaceDirectory ?? (() => NO_DIRECTORY);
  const canPickSso = (directorySync?.useCanAdd ?? (() => false))();
  const enabled = canReadSpaceRoster(space.permissions);
  const canEdit = !space.archived && space.permissions.includes("members.manage");
  const members = useSpaceResource(space.id, "members", enabled);
  const people = useSpacePeopleSearch(space.id);

  const directory = useDirectory(space.id, canEdit);
  const roles = useGovernance(space.id, "roles");
  const groups = useGovernance(space.id, "groups");
  const catalog = useGovernance(space.id, "permission-catalog");
  const write = useSpaceWrite(space.id);
  const [editing, setEditing] = useState(false);
  const [userId, setUserId] = useState("");
  const [direct, setDirect] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [inspected, setInspected] = useState("");

  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [pasted, setPasted] = useState("");

  const [ssoGroups, setSsoGroups] = useState<SsoGroupRef[]>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const [dirKnown, setDirKnown] = useState<PickerPerson[]>([]);
  const picks = splitDirectoryPicks(picked);
  const batch = batchPeople(picks.accounts, pasted);
  const chosen = batch.length + picks.directory.length;
  const nameOf = (id: string) => members.data?.find((m) => m.user_id === id)?.display_name || id;
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const accessTrigger = useRef<HTMLButtonElement | null>(null);
  const selectMember = (member?: SpaceMemberOut) => {
    setAdding(!member);
    setPicked([]);
    setDirKnown([]);
    setPasted("");
    setSsoGroups([]);
    setOutcome(null);
    setUserId(member?.user_id ?? "");
    setDirect(member?.legacy_actions ?? []);
    setRoleIds(member?.role_ids ?? []);
    setEditing(true);
  };
  if (!enabled)
    return (
      <GovernancePanel title={t("common:settings.section.members")}>
        <p className="text-muted-foreground text-sm">{t("common:settings.managementDenied")}</p>
      </GovernancePanel>
    );
  return (
    <div className="flex flex-col gap-4">
      <GovernancePanel
        title={t("common:settings.section.members")}
        description={t("common:settings.membersDescription")}
      >
        <GovernanceError error={members.error ?? roles.error ?? groups.error ?? write.error} />
        {canEdit && (
          <Button
            size="sm"
            className="w-fit self-end"
            onClick={(event) => {
              editTrigger.current = event.currentTarget;
              selectMember();
            }}
          >
            <UserPlus />
            {t("common:settings.addMember")}
          </Button>
        )}
        {members.isPending && <p role="status">{t("common:loading")}</p>}
        <div className="divide-border flex min-w-0 flex-col divide-y rounded-md border">
          {members.data?.map((member) => (
            <div
              key={member.user_id}
              data-space-member={member.user_id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <PersonLabel
                  person={member}
                  card={{ space: space.id, spacePerms: space.permissions }}
                />
                <div className="mt-2 flex flex-wrap gap-1">
                  {member.user_id === space.owner_id && <Badge>{t("common:settings.owner")}</Badge>}
                  {member.role_ids?.map((id) => (
                    <Badge key={id} variant="secondary">
                      {roles.data?.find((r) => r.id === id)?.name ?? id}
                    </Badge>
                  ))}
                  {member.group_ids?.map((id) => (
                    <Badge key={id} variant="outline">
                      {groups.data?.find((g) => g.id === id)?.name ?? id}
                    </Badge>
                  ))}
                  {member.user_id !== space.owner_id &&
                    !member.role_ids?.length &&
                    !member.group_ids?.length && (
                      <Badge variant="outline">{t("common:settings.member")}</Badge>
                    )}
                </div>
                {!!member.legacy_actions?.length && (
                  <p className="text-muted-foreground mt-2 text-xs">
                    {t("common:settings.directCapabilityCount", {
                      count: member.legacy_actions.length,
                    })}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={(event) => {
                    accessTrigger.current = event.currentTarget;
                    setInspected(member.user_id);
                  }}
                >
                  {t("common:settings.viewAccess")}
                </Button>
                {canEdit && member.user_id !== space.owner_id && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={(event) => {
                      editTrigger.current = event.currentTarget;
                      selectMember(member);
                    }}
                  >
                    <Pencil />
                    {t("common:edit")}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </GovernancePanel>
      {editing && canEdit && (
        <Dialog open onOpenChange={(open) => !open && setEditing(false)}>
          <DialogContent
            showCloseButton={false}
            className="bg-background flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col gap-0 overflow-hidden rounded-md border p-0 shadow-lg ring-0 sm:max-w-2xl"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              editTrigger.current?.focus();
            }}
          >
            <DialogHeader className="shrink-0 border-b px-5 py-4 pr-14 sm:px-6">
              <DialogTitle>
                {t(adding ? "common:settings.addMember" : "common:settings.editMember")}
              </DialogTitle>
              <DialogDescription>{t("common:settings.membersDescription")}</DialogDescription>
            </DialogHeader>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-3 right-3"
              onClick={() => setEditing(false)}
              aria-label={t("common:close")}
            >
              <X />
            </Button>
            <form
              className="flex min-h-0 flex-col"
              onSubmit={async (e) => {
                e.preventDefault();
                if (adding) {
                  try {
                    const result = outcomeOf(
                      (await write.mutateAsync({
                        method: "POST",
                        suffix: "/members/batch",
                        body: {
                          people: batch,
                          directory_groups: ssoGroups.map((g) => g.id),
                          directory_people: picks.directory,
                          actions: direct,
                          role_ids: roleIds,
                        },
                      })) as unknown as SpaceMembersAdded,
                    );
                    toast.success(t("common:settings.membersAdded", { count: result.added }));
                    if (result.provisioned)
                      toast.info(t("host:m_7ebe1f064be5", { v0: result.provisioned }));
                    if (result.without_account)
                      toast.info(t("host:m_de67a3aeb0d5", { v0: result.without_account }));
                    if (result.not_found.length || result.ambiguous.length) {

                      setOutcome(result);
                      setPicked([]);
                      setSsoGroups([]);
                      setPasted([...result.not_found, ...result.ambiguous].join("\n"));
                      return;
                    }
                    if (result.existing.length)
                      toast.info(
                        t("common:settings.membersSkipped", {
                          list: result.existing.map(nameOf).join("、"),
                        }),
                      );
                    setEditing(false);
                  } catch {

                  }
                  return;
                }
                try {
                  await write.mutateAsync({
                    method: "PUT",
                    suffix: `/members/${encodeURIComponent(userId)}`,
                    body: { actions: direct, role_ids: roleIds },
                  });
                  setEditing(false);
                  toast.success(t("common:settings.saved"));
                } catch {

                }
              }}
            >
              <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
                {adding ? (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="space-people">{t("common:settings.selectPeople")}</Label>
                    <UserPicker
                      multiple
                      id="space-people"
                      value={picked}
                      search={people.search}
                      searchKey={people.searchKey}
                      known={[...(members.data ?? []), ...dirKnown]}
                      directory={
                        directory.entra
                          ? {
                              searchKey: directory.searchKey,
                              search: async (q, signal) =>
                                (await directory.search(q, signal)).map(directoryPerson),
                            }
                          : undefined
                      }

                      exclude={[space.owner_id, ...(members.data ?? []).map((m) => m.user_id)]}
                      placeholder={t("common:settings.selectPeople")}
                      onChange={setPicked}
                    />
                    {directorySync &&
                      directory.feishu.map((source) => (
                        <directorySync.FeishuProvision
                          key={source.id}
                          source={source}
                          lookup={directory.lookup}
                          onPick={(person) => {
                            const item = directoryPerson(person);
                            setDirKnown((now) => [...now, item]);
                            setPicked((now) =>
                              now.includes(item.user_id) ? now : [...now, item.user_id],
                            );
                          }}
                        />
                      ))}
                    <Label htmlFor="space-paste" className="mt-2">
                      {t("common:settings.pastePeople")}
                    </Label>
                    <Textarea
                      id="space-paste"
                      rows={3}
                      value={pasted}
                      onChange={(event) => setPasted(event.target.value)}
                      placeholder="zhang.san@example.com&#10;lisi"
                    />
                    <p className="text-muted-foreground text-xs">
                      {t("common:settings.pastePeopleHelp")}
                    </p>
                    {canPickSso && directorySync && (
                      <>
                        <Label className="mt-2">{t("host:m_23f1bad5c5e9")}</Label>
                        <directorySync.GroupPicker
                          spaceId={space.id}
                          value={null}
                          onChange={(group) =>
                            group &&
                            setSsoGroups((now) =>
                              now.some((g) => g.id === group.id) ? now : [...now, group],
                            )
                          }
                        />
                        {!!ssoGroups.length && (
                          <div className="flex flex-wrap gap-1.5" data-sso-groups-picked>
                            {ssoGroups.map((group) => (
                              <Badge key={group.id} variant="secondary" className="gap-1">
                                {group.name}
                                <span className="text-muted-foreground">
                                  {t("common:settings.memberCount", { count: group.member_count })}
                                </span>
                                <button
                                  type="button"
                                  aria-label={t("host:m_5ca19b78715c", { v0: group.name })}
                                  onClick={() =>
                                    setSsoGroups((now) => now.filter((g) => g.id !== group.id))
                                  }
                                >
                                  <X className="size-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                        )}
                        <p className="text-muted-foreground text-xs">{t("host:m_11211ed8768f")}</p>
                      </>
                    )}
                    {outcome && (
                      <Alert data-members-outcome>
                        <AlertDescription className="flex flex-col gap-1">
                          {!!outcome.existing.length && (
                            <span>
                              {t("common:settings.membersSkipped", {
                                list: outcome.existing.map(nameOf).join("、"),
                              })}
                            </span>
                          )}
                          {!!outcome.not_found.length && (
                            <span>
                              {t("common:settings.membersNotFound", {
                                list: outcome.not_found.join("、"),
                              })}
                            </span>
                          )}
                          {!!outcome.ambiguous.length && (
                            <span>
                              {t("common:settings.membersAmbiguous", {
                                list: outcome.ambiguous.join("、"),
                              })}
                            </span>
                          )}
                        </AlertDescription>
                      </Alert>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="space-person">{t("common:settings.selectPerson")}</Label>
                    <UserPicker
                      id="space-person"
                      value={userId}
                      search={people.search}
                      searchKey={people.searchKey}
                      known={members.data}
                      exclude={[space.owner_id]}
                      placeholder={t("common:settings.selectPerson")}
                      onChange={(id) => {
                        const member = members.data?.find((m) => m.user_id === id);
                        setUserId(id);
                        setDirect(member?.legacy_actions ?? []);
                        setRoleIds(member?.role_ids ?? []);
                      }}
                    />
                  </div>
                )}
                <div>
                  <h3 className="mb-2 text-sm font-semibold">
                    {t("common:settings.section.roles")}
                  </h3>
                  {roles.data?.length === 0 && (
                    <p className="text-muted-foreground text-sm">{t("common:settings.noRoles")}</p>
                  )}
                  <SelectionChecks
                    options={(roles.data ?? []).map((r) => ({
                      id: r.id,
                      label: r.name,
                      disabled: r.actions.some((a) => !space.permissions.includes(a)),
                    }))}
                    selected={roleIds}
                    onChange={setRoleIds}
                  />
                </div>
                <details className="rounded-md border p-3">
                  <summary className="cursor-pointer text-sm font-medium">
                    {t("common:settings.directCapabilities")}
                  </summary>
                  <div className="mt-3">
                    <SelectionChecks
                      options={(catalog.data?.capabilities ?? [])
                        .filter((c) => MEMBER_ACTIONS.some((a) => a.id === c.id))
                        .map((c) => ({
                          id: c.id,
                          label: capabilityLabel(c.id),
                          disabled: !space.permissions.includes(c.id),
                          detail: c.platform_required
                            ? t("common:settings.platformGate")
                            : undefined,
                        }))}
                      selected={direct}
                      onChange={setDirect}
                    />
                  </div>
                </details>
                <p className="text-muted-foreground text-sm">
                  {t("common:settings.memberScopeHelp")}
                </p>
                <GovernanceError error={write.error} />
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-5 py-3 sm:px-6">
                <Button
                  disabled={(adding ? !chosen && !ssoGroups.length : !userId) || write.isPending}
                >

                  {adding
                    ? ssoGroups.length
                      ? t("common:settings.addMember")
                      : t("common:settings.addMembersSubmit", { count: chosen })
                    : t("common:save")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                  {t("common:cancel")}
                </Button>
                {members.data?.some((m) => m.user_id === userId) && (
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={write.isPending}
                    onClick={async () => {
                      if (!window.confirm(t("common:settings.removeMemberConfirm"))) return;
                      try {
                        await write.mutateAsync({
                          method: "DELETE",
                          suffix: `/members/${encodeURIComponent(userId)}`,
                        });
                        setEditing(false);
                        toast.success(t("common:settings.saved"));
                      } catch {

                      }
                    }}
                  >
                    {t("common:settings.removeMember")}
                  </Button>
                )}
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {inspected && (
        <MemberPermissionDialog
          key={`${space.id}:${inspected}`}
          space={space}
          userId={inspected}
          onClose={() => setInspected("")}
          onRestoreFocus={() => accessTrigger.current?.focus()}
        />
      )}
    </div>
  );
}
