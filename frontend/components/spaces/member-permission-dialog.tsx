"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, File, Folder, Search, Shield, X } from "lucide-react";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Badge } from "@/components/ui/badge";
import { UserRef } from "@/components/user-ref";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useGovernanceWrite, useMemberAccess } from "@/lib/authorization-hooks";
import { ApiError } from "@/lib/api";
import { useSpaceIdentity } from "@/lib/space-hooks";
import type { SpaceSummary } from "@/lib/contracts.gen";
import type { GrantScope } from "@/lib/folder-access";
import {
  buildMemberPermissionTree,
  flattenMemberPermissionTree,
  memberResourceKey,
  prepareMemberPermissionBatch,
  type MemberPermissionResource,
  type MemberPermissionRow,
} from "@/lib/member-permission-tree";
import type { PermissionPatch, PermissionPatchValue } from "@/lib/people-permissions";
import { capabilityLabel, GovernanceError, PermissionsExplanation } from "./governance-shared";

type ResourceAction = MemberPermissionResource["permissions"][number];

const columns: ResourceAction[] = ["view", "edit", "delete", "export", "manage"];
const patchOptions: PermissionPatchValue[] = ["keep", "allow", "deny", "remove"];
const key = (id: string) => `common:settings.memberTree.${id}`;

export function MemberPermissionTable({
  rows,
  selected,
  expanded,
  search,
  blocked,
  owner,
  onSelect,
  onToggle,
  onDetails,
}: {
  rows: MemberPermissionRow[];
  selected: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
  search: string;
  blocked: boolean;
  owner: boolean;
  onSelect: (keys: string[], checked: boolean) => void;
  onToggle: (key: string) => void;
  onDetails: (resource: MemberPermissionResource) => void;
}) {
  useLocale();
  const eligible = rows
    .filter(({ node }) => node.resource.can_manage && !node.resource.shared && !owner)
    .map(({ node }) => node.key);
  const count = eligible.filter((id) => selected.has(id)).length;
  return (
    <Table
      role="treegrid"
      aria-label={t(key("table"))}
      className="min-w-[780px]"
      containerClassName="min-h-0 flex-1 overflow-auto overscroll-contain rounded-md border"
    >
      <TableHeader className="bg-background sticky top-0 z-10 shadow-[0_1px_0_var(--border)]">
        <TableRow>
          <TableHead className="w-10 px-3">
            <Checkbox
              aria-label={t(key("selectVisible"))}
              checked={
                count > 0 && count < eligible.length
                  ? "indeterminate"
                  : eligible.length > 0 && count === eligible.length
              }
              disabled={blocked || !eligible.length}
              onCheckedChange={(checked) => onSelect(eligible, checked === true)}
            />
          </TableHead>
          <TableHead className="min-w-64">{t(key("resource"))}</TableHead>
          {columns.map((action) => (
            <TableHead key={action} className="w-16 px-2 text-center">
              {t(`common:settings.action.${action}`)}
            </TableHead>
          ))}
          <TableHead className="w-28">{t(key("source"))}</TableHead>
          <TableHead className="w-12">
            <span className="sr-only">{t(key("details"))}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ node, depth }) => {
          const resource = node.resource;
          const expandable = node.children.length > 0;
          const sources = [
            ...new Set(
              resource.explanation.flatMap((item) => item.sources.map((source) => source.kind)),
            ),
          ];
          return (
            <TableRow
              key={node.key}
              data-member-resource={node.key}
              aria-level={depth + 1}
              aria-expanded={
                expandable ? Boolean(search.trim()) || expanded.has(node.key) : undefined
              }
              aria-selected={selected.has(node.key)}
              data-state={selected.has(node.key) ? "selected" : undefined}
            >
              <TableCell className="px-3">
                <Checkbox
                  aria-label={t(key("selectResource"), { name: resource.name })}
                  checked={selected.has(node.key)}
                  disabled={blocked || owner || !resource.can_manage || resource.shared}
                  onCheckedChange={(checked) => onSelect([node.key], checked === true)}
                />
              </TableCell>
              <TableCell>
                <div
                  className="flex min-w-0 items-center gap-2"
                  style={{ paddingInlineStart: Math.min(depth, 12) * 18 }}
                >
                  {expandable ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t(key(expanded.has(node.key) ? "collapse" : "expand"), {
                        name: resource.name,
                      })}
                      disabled={Boolean(search.trim())}
                      onClick={() => onToggle(node.key)}
                    >
                      {expanded.has(node.key) || search.trim() ? <ChevronDown /> : <ChevronRight />}
                    </Button>
                  ) : (
                    <span className="w-7 shrink-0" />
                  )}
                  {resource.kind === "folder" ? (
                    <Folder className="text-muted-foreground size-4 shrink-0" />
                  ) : (
                    <File className="text-muted-foreground size-4 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <button
                      className="text-left text-sm font-medium whitespace-normal hover:underline"
                      onClick={() => onDetails(resource)}
                    >
                      {resource.name}
                    </button>
                    <div className="text-muted-foreground text-xs">
                      {t(`common:settings.kind.${resource.kind}`)}
                      {!resource.inherit && !resource.shared && (
                        <span> · {t(key("independent"))}</span>
                      )}
                    </div>
                  </div>
                </div>
              </TableCell>
              {columns.map((action) => {
                const explanation = resource.explanation.find((item) => item.action === action);
                const allowed = explanation?.allowed ?? false;
                return (
                  <TableCell
                    key={action}
                    className="px-2 text-center"
                    data-member-action={action}
                    data-allowed={explanation ? String(allowed) : "unsupported"}
                  >
                    {explanation ? (
                      <span
                        className={
                          allowed ? "text-primary inline-flex" : "text-muted-foreground inline-flex"
                        }
                        title={t(allowed ? "common:settings.allowed" : "common:settings.denied")}
                      >
                        <span className="sr-only">
                          {t(allowed ? "common:settings.allowed" : "common:settings.denied")}
                        </span>
                        {allowed ? (
                          <Check aria-hidden className="size-4" />
                        ) : (
                          <X aria-hidden className="size-4" />
                        )}
                      </span>
                    ) : (
                      <span className="text-muted-foreground" aria-label={t(key("notApplicable"))}>
                        —
                      </span>
                    )}
                  </TableCell>
                );
              })}
              <TableCell className="max-w-40 text-xs whitespace-normal">
                {resource.shared
                  ? t(key("shared"))
                  : sources.length
                    ? sources.map((source) => t(`common:settings.source.${source}`)).join(" · ")
                    : t("common:settings.noSource")}
                {resource.explanation.some((item) =>
                  item.sources.some((source) => source.effect === "deny"),
                ) && (
                  <Badge variant="destructive" className="mt-1">
                    {t("common:settings.folderPermissions.sourceDeny")}
                  </Badge>
                )}
              </TableCell>
              <TableCell className="px-2">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t(key("resourceDetails"), { name: resource.name })}
                  onClick={() => onDetails(resource)}
                >
                  <Shield />
                </Button>
              </TableCell>
            </TableRow>
          );
        })}
        {!rows.length && (
          <TableRow>
            <TableCell colSpan={9} className="text-muted-foreground py-10 text-center">
              {t("common:settings.noResources")}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}

export function MemberPermissionDialog({
  space,
  userId,
  onClose,
  onRestoreFocus,
}: {
  space: SpaceSummary;
  userId: string;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  useLocale();
  const access = useMemberAccess(space.id, userId);
  const write = useGovernanceWrite(space.id);
  const { tenant, actor } = useSpaceIdentity();
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(new Set<string>());
  const [selected, setSelected] = useState(new Set<string>());
  const [scope, setScope] = useState<GrantScope>("self");
  const [patch, setPatch] = useState<PermissionPatch>({});
  const [editingSnapshot, setEditingSnapshot] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const accessRevoked =
    access.error instanceof ApiError && [401, 403, 404].includes(access.error.status);
  const accessData = accessRevoked ? undefined : access.data;
  const resources: MemberPermissionResource[] | undefined = accessData?.resources;
  const tree = useMemo(() => buildMemberPermissionTree(resources ?? []), [resources]);
  const localRows = flattenMemberPermissionTree(tree.local, expanded, search);
  const sharedRows = flattenMemberPermissionTree(tree.shared, expanded, search);
  const selectedResources = (resources ?? []).filter((resource) =>
    selected.has(memberResourceKey(resource)),
  );
  const snapshot = JSON.stringify([tenant, actor, selectedResources]);
  const stale = editingSnapshot !== null && editingSnapshot !== snapshot;
  const owner = userId === space.owner_id;

  const [before, after] = t("common:settings.memberResources", { name: "\u0001" }).split("\u0001");
  const writeBlocked =
    write.error instanceof ApiError && [401, 403, 404, 409].includes(write.error.status);
  const blocked =
    !actor ||
    space.archived ||
    access.isFetching ||
    Boolean(access.error) ||
    write.isPending ||
    writeBlocked;
  const canSave = !blocked && !owner && !stale;
  const detailResource = resources?.find((resource) => memberResourceKey(resource) === detail);
  const allowedActions = selectedResources.length
    ? (
        selectedResources[0].grantable_actions_by_scope?.[
          selectedResources[0].kind === "folder" ? scope : "self"
        ] ?? []
      ).filter((action) =>
        selectedResources.every((resource) =>
          (
            resource.grantable_actions_by_scope?.[resource.kind === "folder" ? scope : "self"] ?? []
          ).includes(action),
        ),
      )
    : [];
  const prepared = prepareMemberPermissionBatch(selectedResources, userId, scope, patch);
  const select = (ids: string[], checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      ids.forEach((id) => (checked ? next.add(id) : next.delete(id)));
      return next;
    });
    setEditingSnapshot(null);
    setPatch({});
    write.reset();
  };
  const resetDraft = () => {
    setEditingSnapshot(null);
    setPatch({});
    write.reset();
  };
  const save = async () => {
    if (!canSave || !prepared.ok) return;
    try {
      await write.mutateAsync({
        method: "POST",
        suffix: `members/${encodeURIComponent(userId)}/access/batch`,
        body: { items: prepared.items },
      });
      resetDraft();
      setSelected(new Set());
      toast.success(t(key("saved")));
    } catch {

    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !write.isPending && onClose()}>
      <DialogContent
        data-member-permission-dialog
        showCloseButton={false}
        className="bg-background flex h-[min(850px,calc(100dvh-2rem))] min-h-0 flex-col gap-0 overflow-hidden rounded-md border p-0 shadow-lg ring-0 sm:max-w-6xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-14 sm:px-6">
          <DialogTitle className="leading-6 break-words">
            {before}
            <UserRef id={userId} name={accessData?.display_name} plain />
            {after}
          </DialogTitle>
          <DialogDescription>{t(key("description"))}</DialogDescription>
        </DialogHeader>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={write.isPending}
          className="absolute top-3 right-3"
          onClick={onClose}
          aria-label={t("common:close")}
        >
          <X />
        </Button>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-4 py-4 sm:px-6">
          <GovernanceError
            error={access.error ?? write.error}
            retry={() => {
              resetDraft();
              void access.refetch();
            }}
          />
          {owner && <p className="text-muted-foreground text-xs">{t(key("ownerHelp"))}</p>}
          {space.archived && (
            <p className="text-muted-foreground text-xs">{t("common:settings.archivedHelp")}</p>
          )}
          {access.isPending && <p role="status">{t("common:loading")}</p>}
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="relative min-w-36 flex-1">
              <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
              <Input
                aria-label={t(key("search"))}
                placeholder={t(key("search"))}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-9"
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setExpanded(
                  new Set(
                    (resources ?? [])
                      .filter((resource) => resource.kind === "folder")
                      .map(memberResourceKey),
                  ),
                )
              }
            >
              {t(key("expandAll"))}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setExpanded(new Set())}>
              {t(key("collapseAll"))}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={write.isPending || access.isFetching}
              title={t("common:settings.reloadAccessHelp")}
              onClick={() => {
                resetDraft();
                void access.refetch();
              }}
            >
              {t("common:settings.reloadAccess")}
            </Button>
          </div>
          {accessData && (
            <details className="shrink-0 text-xs">
              <summary className="text-muted-foreground cursor-pointer">
                {t(key("operations"), { count: accessData.actions.length })}
              </summary>
              <div className="mt-2 flex max-h-28 flex-wrap gap-1 overflow-auto">
                {accessData.actions.map((action) => (
                  <Badge key={action} variant="outline">
                    {capabilityLabel(action)}
                  </Badge>
                ))}
              </div>
            </details>
          )}
          <div className="flex shrink-0 items-center gap-2 text-sm font-medium">
            <Folder className="size-4" />
            {space.name}
            <Badge variant="outline">
              {localRows.length}/
              {tree.local.length
                ? (resources ?? []).filter((resource) => !resource.shared).length
                : 0}
            </Badge>
          </div>
          <MemberPermissionTable
            rows={localRows}
            selected={selected}
            expanded={expanded}
            search={search}
            blocked={blocked}
            owner={owner}
            onSelect={select}
            onToggle={(id) =>
              setExpanded((current) => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            onDetails={(resource) => setDetail(memberResourceKey(resource))}
          />
          {sharedRows.length > 0 && (
            <details className="shrink-0 rounded-md border p-2 text-sm">
              <summary className="text-muted-foreground cursor-pointer">
                {t(key("sharedReferences"), { count: sharedRows.length })}
              </summary>
              <div className="mt-2 flex max-h-40 flex-col gap-1 overflow-auto">
                {sharedRows.map(({ node }) => (
                  <Button
                    key={node.key}
                    variant="ghost"
                    className="justify-start whitespace-normal"
                    onClick={() => setDetail(node.key)}
                  >
                    {node.resource.name}
                    <Badge variant="outline">{t(key("shared"))}</Badge>
                  </Button>
                ))}
              </div>
            </details>
          )}
        </div>
        <div
          className="bg-background flex shrink-0 flex-col gap-3 border-t px-4 py-3 sm:px-6"
          data-member-bulk-toolbar
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-sm" aria-live="polite">
              {t(key("selected"), { count: selected.size })}
            </p>
            <div className="flex gap-2">
              {selected.size > 0 && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={blocked}
                    onClick={() => select([...selected], false)}
                  >
                    {t(key("clear"))}
                  </Button>
                  <Button
                    size="sm"
                    disabled={
                      blocked ||
                      owner ||
                      selectedResources.length !== selected.size ||
                      selected.size > 100 ||
                      !selected.size
                    }
                    onClick={() => {
                      resetDraft();
                      setEditingSnapshot(snapshot);
                    }}
                  >
                    {t(key("adjust"))}
                  </Button>
                </>
              )}
              <Button variant="outline" size="sm" disabled={write.isPending} onClick={onClose}>
                {t("common:close")}
              </Button>
            </div>
          </div>
          {editingSnapshot !== null && (
            <div
              className="flex max-h-[45dvh] flex-col gap-3 overflow-auto"
              data-member-bulk-editor
            >
              <p className="text-muted-foreground text-xs">{t(key("bulkHelp"))}</p>
              {selectedResources.some((resource) => resource.kind === "folder") && (
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor="member-folder-scope">
                    {t("common:settings.folderPermissions.scopeLabel")}
                  </Label>
                  <Select
                    value={scope}
                    disabled={blocked || stale}
                    onValueChange={(value) => {
                      setScope(value as GrantScope);
                      setPatch({});
                    }}
                  >
                    <SelectTrigger id="member-folder-scope" className="w-full sm:w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(["self", "self_and_descendants", "descendants"] as const).map((value) => (
                        <SelectItem key={value} value={value}>
                          {t(`common:settings.folderPermissions.scope.${value}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {allowedActions.map((action) => (
                  <div key={action} className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor={`member-patch-${action}`}>
                      {t(`common:settings.action.${action}`)}
                    </Label>
                    <Select
                      value={patch[action] ?? "keep"}
                      disabled={!canSave}
                      onValueChange={(value) =>
                        setPatch((current) => ({
                          ...current,
                          [action]: value as PermissionPatchValue,
                        }))
                      }
                    >
                      <SelectTrigger
                        id={`member-patch-${action}`}
                        className="w-full"
                        data-member-patch={action}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {patchOptions.map((value) => (
                          <SelectItem key={value} value={value}>
                            {t(key(`patch.${value}`))}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
              {!allowedActions.length && (
                <p className="text-muted-foreground text-xs">{t(key("noCommonActions"))}</p>
              )}
              {stale && (
                <p role="alert" className="text-destructive text-sm">
                  {t(key("changed"))}
                </p>
              )}
              {!prepared.ok && !["empty", "unsupported_actions"].includes(prepared.reason) && (
                <p role="alert" className="text-destructive text-xs">
                  {t(key(`error.${prepared.reason}`))}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" disabled={write.isPending} onClick={resetDraft}>
                  {t("common:cancel")}
                </Button>
                <Button
                  size="sm"
                  data-member-batch-save
                  disabled={!canSave || !prepared.ok}
                  onClick={() => void save()}
                >
                  {t(write.isPending ? "common:loading" : key("save"))}
                </Button>
              </div>
            </div>
          )}
        </div>
        {detailResource && (
          <Dialog open onOpenChange={(open) => !open && setDetail(null)}>
            <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle>{detailResource.name}</DialogTitle>
                <DialogDescription>{t(key("detailsHelp"))}</DialogDescription>
              </DialogHeader>
              <div className="min-h-0 overflow-auto">
                <PermissionsExplanation explanation={detailResource.explanation} />
                <div className="mt-4 flex flex-col gap-2">
                  <p className="text-sm font-medium">{t(key("directRules"))}</p>
                  {detailResource.direct_grants?.length ? (
                    detailResource.direct_grants.map((grant, index) => (
                      <div
                        key={index}
                        className="flex flex-wrap gap-1 rounded-md border p-2 text-xs"
                      >
                        <Badge variant={grant.effect === "deny" ? "destructive" : "secondary"}>
                          {t(key(`patch.${grant.effect ?? "allow"}`))}
                        </Badge>
                        <span>
                          {t(
                            `common:settings.folderPermissions.scope.${grant.apply_to ?? "self_and_descendants"}`,
                          )}
                        </span>
                        <span>
                          {(grant.actions ?? [])
                            .map((action) => t(`common:settings.action.${action}`))
                            .join(" · ")}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-muted-foreground text-xs">{t(key("noDirectRules"))}</p>
                  )}
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}
