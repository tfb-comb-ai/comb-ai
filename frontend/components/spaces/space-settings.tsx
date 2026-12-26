"use client";

import { UserRef } from "@/components/user-ref";
import { McpCallSettings } from "@/components/settings/mcp-call-settings";
import { useRef, useState } from "react";
import Link from "next/link";
import { Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";
import { localizedRecordField } from "@/i18n/record-text";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { RecycleWorkspace } from "@/components/recycle/workspace";
import { VariablesSettings } from "@/components/settings/variable-settings";
import CredentialsPage from "@/app/(app)/admin/credentials/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Field, FieldGroup } from "@/components/ui/field";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { UserPicker } from "@/components/user-picker";
import type { SpaceSummary, SpaceTransfer } from "@/lib/contracts.gen";
import { useSpaceIdentity, useSpaceResource, useSpaceWrite } from "@/lib/space-hooks";
import { useGovernance } from "@/lib/authorization-hooks";
import { settingsHref } from "@/lib/settings-route";
import { canDeleteTeamSpace } from "@/lib/space-deletion";
import { CodeValue } from "@/components/code-value";
import { ee } from "@/lib/ee";
import { DataPermissions } from "./data-permissions";
import { SpaceDataConnections } from "./space-data-connections";
import { SpaceMembers } from "./space-members";
import { SpaceRoles, SpaceGroups } from "./roles-and-groups";
import { SpaceResources } from "./resource-access";
import { FolderPermissionsPanel } from "./folder-permissions";
import { SpaceDeleteDialog } from "./space-delete-dialog";
import { GovernancePanel, capabilityLabel } from "./governance-shared";

export function QueryError({ error }: { error: Error | null }) {
  return error ? (
    <Alert variant="destructive">
      <AlertDescription>{error.message}</AlertDescription>
    </Alert>
  ) : null;
}

export function SpaceSettings({
  space,
  allSpaces,
  section = "overview",
}: {
  space: SpaceSummary;
  allSpaces: SpaceSummary[];
  section?: string;
}) {
  const { me } = useSpaceIdentity();
  const platformAdmin = me.data?.role === "admin";
  switch (section) {
    case "members":
      return <SpaceMembers space={space} />;
    case "roles":
      return <SpaceRoles space={space} />;
    case "groups":
      return <SpaceGroups space={space} />;
    case "resources":
      return <SpaceResources space={space} />;
    case "row-policy":
      return <DataPermissions space={space} />;
    case "connections":
      return <SpaceDataConnections space={space} allSpaces={allSpaces} />;
    case "variables":
      return <VariablesSettings scope="space" spaceId={space.id} />;
    case "credentials":
      return (
        <div className="flex flex-col gap-4">
          <Alert>
            <AlertDescription>{translate("common:settings.credentialGate")}</AlertDescription>
          </Alert>
          {platformAdmin && <CredentialsPage scope="space" spaceId={space.id} />}
          <SpaceResources space={space} onlyKind="credential" />
        </div>
      );
    case "folders-domains":
      return (
        <div className="flex flex-col gap-4">
          <GovernancePanel
            title={translate("common:settings.folders")}
            description={translate("common:settings.foldersHelp")}
          >
            <Button asChild variant="outline" className="w-fit">
              <Link href={`/data-factory?space=${encodeURIComponent(space.id)}`}>
                {translate("common:settings.openDataFactory")}
              </Link>
            </Button>
          </GovernancePanel>
          <FolderPermissionsPanel key={space.id} space={space} />
        </div>
      );
    case "recycle":
      return <RecycleWorkspace spaceId={space.id} />;
    case "general":
      return <SpaceGeneral space={space} />;
    case "mcp-calls":
      return <McpCallSettings mode="manage" space={space.id} />;
    default: {

      const Extra = ee.spaceSections[section]?.Component;
      return Extra ? <Extra space={space} /> : <SpaceOverview space={space} />;
    }
  }
}

function SpaceOverview({ space }: { space: SpaceSummary }) {
  const { locale } = useLocale();
  const catalog = useGovernance(space.id, "resources");
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <GovernancePanel
        title={localizedRecordField(space, "name", locale)}
        description={translate("common:settings.spaceOverviewDescription")}
      >
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">
            {translate(
              space.kind === "personal"
                ? "common:settings.personalSpaces"
                : "common:settings.teamSpaces",
            )}
          </Badge>
          <Badge variant="secondary">
            {translate(
              space.archived ? "common:settings.filter.archived" : "common:settings.filter.active",
            )}
          </Badge>
        </div>
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground text-xs">{translate("common:settings.owner")}</dt>
            <dd className="mt-1 text-sm font-medium break-words">
              <UserRef
                id={space.owner_id}
                name={space.owner_name}
                space={space.id}
                spacePerms={space.permissions}
              />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">
              {translate("common:settings.section.members")}
            </dt>
            <dd className="mt-1 text-xl font-semibold">{space.member_count ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">
              {translate("common:settings.section.resources")}
            </dt>
            <dd className="mt-1 text-xl font-semibold">{space.resource_count ?? "—"}</dd>
          </div>
        </dl>
        {space.archived && (
          <Alert>
            <AlertDescription>{translate("common:settings.archivedHelp")}</AlertDescription>
          </Alert>
        )}
        <p className="text-muted-foreground text-sm">
          {translate("common:settings.spaceBoundaryHelp")}
        </p>
      </GovernancePanel>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {["members", "resources", "connections", "row-policy"].map((section) => (
          <Button
            key={section}
            asChild
            variant="outline"
            className="h-auto min-h-12 justify-start whitespace-normal"
          >
            <Link href={settingsHref({ scope: "spaces", section, targetSpace: space.id })}>
              {translate(`common:settings.section.${section}`)}
            </Link>
          </Button>
        ))}
      </div>
      <GovernancePanel title={translate("common:settings.resourceDistribution")}>
        <QueryError error={catalog.error} />
        <div className="grid gap-3 sm:grid-cols-3">
          {Object.entries(catalog.data?.counts ?? {}).map(([kind, count]) => (
            <div key={kind} className="rounded-md border p-3">
              <p className="text-muted-foreground text-xs">
                {translate(`common:settings.kind.${kind}`)}
              </p>
              <p className="mt-1 text-xl font-semibold">{count}</p>
            </div>
          ))}
        </div>
        {catalog.isPending && <p role="status">{translate("common:loading")}</p>}
      </GovernancePanel>
      <details className="rounded-md border p-4">
        <summary className="cursor-pointer text-sm font-medium">
          {translate("common:settings.myCapabilities")}
        </summary>
        <div className="mt-3 flex flex-wrap gap-2">
          {space.permissions.map((id) => (
            <Badge key={id} variant="outline">
              {id === "space.manage" ? translate("common:settings.owner") : capabilityLabel(id)}
            </Badge>
          ))}
        </div>
      </details>
    </div>
  );
}

function SpaceGeneral({ space }: { space: SpaceSummary }) {
  useLocale();
  const { me } = useSpaceIdentity();
  const write = useSpaceWrite(space.id);
  const [name, setName] = useState(space.name);
  const [deleting, setDeleting] = useState(false);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const canManage = space.permissions.includes("space.manage");
  const save = async (body: { name?: string; archived?: boolean }) => {
    try {
      await write.mutateAsync({
        method: "PATCH",
        body: { ...body, expected_revision: space.revision },
      });
      toast.success(translate("common:settings.saved"));
    } catch {

    }
  };
  if (!canManage)
    return (
      <GovernancePanel title={translate("common:settings.section.general")}>
        <p className="text-muted-foreground text-sm">
          {translate("common:settings.managementDenied")}
        </p>
      </GovernancePanel>
    );
  return (
    <div className="flex flex-col gap-5">
      <GovernancePanel title={translate("common:settings.section.general")}>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ name: name.trim() });
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Label htmlFor="space-name">{translate("host:m_39d0533d0b20")}</Label>
            <Input
              id="space-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
              required
              disabled={space.archived}
            />
          </div>
          <Button
            disabled={write.isPending || !name.trim() || name === space.name || space.archived}
          >
            {translate("host:m_a3030bf8f16d")}
          </Button>
        </form>
        <div className="mt-5 flex flex-col gap-2">
          <Label>{translate("host:m_489c0b7bbcec")}</Label>
          <CodeValue id="space-code" code={space.code} />
          <p className="text-muted-foreground text-sm">{translate("host:m_b4269a7e7330")}</p>
        </div>
        <QueryError error={write.error} />
      </GovernancePanel>
      {space.kind === "team" && (
        <>
          <GovernancePanel
            title={translate("common:settings.dangerZone")}
            description={translate("common:settings.dangerHelp")}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground min-w-0 flex-1 text-sm">
                {translate(
                  space.archived
                    ? "common:settings.restoreSpaceHelp"
                    : "common:settings.archiveSpaceHelp",
                )}
              </p>
              <Button
                variant="outline"
                disabled={write.isPending}
                onClick={() => {
                  if (!space.archived && !window.confirm(translate("host:m_4927f536be55"))) return;
                  void save({ archived: !space.archived });
                }}
              >
                {translate(space.archived ? "host:m_86fdfe238821" : "host:m_ddef45214089")}
              </Button>
            </div>
            {canDeleteTeamSpace(space, me.data?.actor_id) ? (
              <>
                <Separator />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-muted-foreground min-w-0 flex-1 text-sm">
                    {translate("common:settings.deleteSpaceHelp")}
                  </p>
                  <Button
                    ref={deleteTrigger}
                    data-space-delete={space.id}
                    variant="destructive"
                    disabled={write.isPending}
                    onClick={() => setDeleting(true)}
                  >
                    <Trash2 data-icon="inline-start" />
                    {translate("common:settings.deleteSpace")}
                  </Button>
                </div>
              </>
            ) : !space.archived && space.owner_id === me.data?.actor_id ? (
              <>
                <Separator />
                <p className="text-muted-foreground text-sm">
                  {translate("common:settings.deleteSpaceArchiveFirst")}
                </p>
              </>
            ) : null}
          </GovernancePanel>
          <TransferSpace space={space} />
        </>
      )}
      {deleting && (
        <SpaceDeleteDialog
          space={space}
          trigger={deleteTrigger}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}

function TransferSpace({ space }: { space: SpaceSummary }) {
  const { locale: uiLocale } = useLocale();

  const members = useSpaceResource(space.id, "members");
  const write = useSpaceWrite(space.id);
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{translate("host:m_56e3e64c05f2")}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground mb-4 text-sm"> {translate("host:m_62c5f50f1135")} </p>
        <form
          className="flex flex-col gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!window.confirm(translate("host:m_f2db54b1f398"))) return;
            const body: SpaceTransfer = {
              new_owner_id: target,
              expected_revision: space.revision,
              reason: reason.trim(),
            };
            try {
              await write.mutateAsync({ method: "POST", suffix: "/transfer", body });
              toast.success(translate("host:m_ed5475294273"));
            } catch {

            }
          }}
        >
          <FieldGroup>
            <Field>
              <Label htmlFor="transfer-owner">{translate("host:m_dac1fc5ed139")}</Label>
              <UserPicker
                id="transfer-owner"
                value={target}
                onChange={setTarget}
                people={members.data ?? []}
                exclude={[space.owner_id]}
                placeholder={translate("host:m_0790f0334f62")}
              />
            </Field>
            <Field>
              <Label htmlFor="transfer-reason">{translate("host:m_1d8c68ffede6")}</Label>
              <Input
                id="transfer-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={1000}
                required
              />
            </Field>
          </FieldGroup>
          <Button
            type="submit"
            variant="outline"
            disabled={!target || !reason.trim() || write.isPending || members.isError}
          >
            {" "}
            {translate("host:m_5cae53a50a0d")}{" "}
          </Button>
          <QueryError error={members.error ?? write.error} />
        </form>
      </CardContent>
    </Card>
  );
}
