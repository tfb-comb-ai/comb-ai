"use client";

import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Search, Shield, X } from "lucide-react";
import { Download, Trash2 } from "@/components/icons/animated";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { useIsMobile } from "@/hooks/use-mobile";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { UserRef } from "@/components/user-ref";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useResourcePeopleAccess } from "@/lib/authorization-hooks";
import { ApiError } from "@/lib/api";
import type {
  PermissionSource,
  ResourceGrant,
  ResourcePersonAccess,
  ResourceSummary,
  SpaceSummary,
} from "@/lib/contracts.gen";
import {
  presetActions,
  grantKey,
  normalizeGrant,
  type AccessPreset,
  type GrantScope,
  type ScopedGrantDraft,
} from "@/lib/folder-access";
import {
  applyBulkPermissionPatch,
  peoplePermissionsCsv,
  revokePeopleDirectGrants,
} from "@/lib/people-permissions";
import { GovernanceError, PermissionsExplanation } from "./governance-shared";
import { saveToDownloadCenter } from "@/lib/download-center";

const text = (key: string, values?: Record<string, string | number>) =>
  t(`common:resourcePeople.${key}`, values);
const matrixActions = ["view", "edit", "delete", "export", "manage"] as const;
const patchStates = ["keep", "allow", "deny", "remove"] as const;
type PatchState = (typeof patchStates)[number];
type ResourceAction = NonNullable<ResourceGrant["actions"]>[number];
type PermissionPatch = Partial<Record<ResourceAction, PatchState>>;
type ScopeLimits = Partial<Record<GrantScope, readonly ResourceAction[]>>;
type PermissionResource = Pick<ResourceSummary, "kind" | "id" | "name">;

function sourceLabel(source: PermissionSource): string {
  const kind = t(`common:settings.source.${source.kind}`);
  const name =
    source.name && !["owner", "legacy", "shared"].includes(source.kind) ? ` · ${source.name}` : "";
  const effect =
    source.effect === "deny" ? `${t("common:settings.folderPermissions.effect.deny")} · ` : "";
  return `${effect}${kind}${name}`;
}

function sourceSummary(person: ResourcePersonAccess): string {
  return (
    [...new Set(person.explanation.flatMap((item) => item.sources.map(sourceLabel)))].join(" / ") ||
    text("noSources")
  );
}

export function ResourcePeopleDraftSummary({
  savedGrants,
  draftGrants,
  people,
  space,
}: {
  savedGrants: ResourceGrant[];
  draftGrants: ScopedGrantDraft<ResourceAction>[];
  people: ResourcePersonAccess[];
  space?: SpaceSummary;
}) {
  useLocale();
  const users = new Set(
    [...savedGrants, ...draftGrants]
      .filter((grant) => grant.subject_type === "user")
      .map((grant) => grant.subject_id),
  );
  const canonical = (grants: ResourceGrant[], id: string) =>
    JSON.stringify(
      grants
        .filter((grant) => grant.subject_type === "user" && grant.subject_id === id)
        .map((grant) => {
          const normalized = normalizeGrant(grant);
          return [grantKey(normalized), [...normalized.actions].sort()];
        })
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  const changed = [...users].filter(
    (id) => canonical(savedGrants, id) !== canonical(draftGrants, id),
  );
  if (!changed.length) return null;
  return (
    <Alert>
      <AlertDescription className="flex flex-col gap-2">
        <p>{text("unsavedChanges", { count: changed.length })}</p>
        <div className="flex flex-wrap gap-1">
          {changed.map((id) => (
            <Badge key={id} data-draft-person-id={id} variant="outline">
              <UserRef
                id={id}
                name={people.find((person) => person.user_id === id)?.display_name}
                space={space?.id}
                spacePerms={space?.permissions}
              />
            </Badge>
          ))}
        </div>
        <p className="text-xs">{text("draftNotice")}</p>
      </AlertDescription>
    </Alert>
  );
}

export function ResourcePeopleMatrix({
  items,
  resourceActions,
  selected,
  blocked,
  onSelect,
  onAdjust,
  space,
}: {
  space?: SpaceSummary;
  items: ResourcePersonAccess[];
  resourceActions: readonly string[];
  selected: ReadonlySet<string>;
  blocked: boolean;
  onSelect: (id: string, selected: boolean) => void;
  onAdjust: (id: string, trigger: HTMLButtonElement) => void;
}) {
  useLocale();
  const mobile = useIsMobile();
  const actual = (person: ResourcePersonAccess, action: string) => {
    const supported = resourceActions.includes(action);
    const allowed = supported && person.allowed_actions.includes(action as ResourceAction);
    return (
      <span
        data-person-action={action}
        data-allowed={supported ? String(allowed) : "unsupported"}
        aria-label={
          supported
            ? t(allowed ? "common:settings.allowed" : "common:settings.denied")
            : text("notSupported")
        }
      >
        {!supported ? (
          "—"
        ) : allowed ? (
          <Check className="text-primary inline size-4" aria-hidden />
        ) : (
          <X className="text-muted-foreground inline size-4" aria-hidden />
        )}
      </span>
    );
  };
  const select = (person: ResourcePersonAccess) => (
    <Checkbox
      aria-label={text("selectPerson", { name: person.display_name })}
      checked={selected.has(person.user_id)}
      disabled={blocked || person.is_owner}
      onCheckedChange={(value) => onSelect(person.user_id, value === true)}
    />
  );
  const name = (person: ResourcePersonAccess) => (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="font-medium break-words">
        <UserRef
          id={person.user_id}
          name={person.display_name}
          space={space?.id}
          spacePerms={space?.permissions}
        />
      </span>
      {person.is_owner && <Badge variant="outline">{text("owner")}</Badge>}
    </div>
  );
  const actions = (person: ResourcePersonAccess) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="min-h-9"
      disabled={blocked || person.is_owner}
      onClick={(event) => onAdjust(person.user_id, event.currentTarget)}
    >
      {text("adjust")}
    </Button>
  );
  const reasons = (person: ResourcePersonAccess) => (
    <details data-permission-reasons className="min-w-0">
      <summary className="cursor-pointer py-2 text-xs">{text("reasons")}</summary>
      <div className="mt-2 min-w-0">
        <PermissionsExplanation explanation={person.explanation} />
      </div>
    </details>
  );
  if (mobile)
    return (
      <div className="divide-y rounded-md border">
        {items.map((person) => (
          <article
            key={person.user_id}
            data-person-id={person.user_id}
            data-person-owner={person.is_owner}
            className="flex min-w-0 flex-col gap-3 p-3"
          >
            <div className="flex items-start gap-3">
              <span className="flex min-h-11 items-center">{select(person)}</span>
              {name(person)}
              <div className="ml-auto">{actions(person)}</div>
            </div>
            <dl className="grid grid-cols-3 gap-3">
              {matrixActions.map((action) => (
                <div key={action} className="flex flex-col gap-1 text-xs">
                  <dt className="text-muted-foreground">{t(`common:settings.action.${action}`)}</dt>
                  <dd>{actual(person, action)}</dd>
                </div>
              ))}
            </dl>
            <p className="text-muted-foreground text-xs break-words">{sourceSummary(person)}</p>
            {reasons(person)}
          </article>
        ))}
      </div>
    );
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <span className="sr-only">{text("selectionHelp")}</span>
            </TableHead>
            <TableHead>{text("title")}</TableHead>
            {matrixActions.map((action) => (
              <TableHead key={action} className="text-center">
                {t(`common:settings.action.${action}`)}
              </TableHead>
            ))}
            <TableHead>{text("sources")}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((person) => (
            <TableRow
              key={person.user_id}
              data-person-id={person.user_id}
              data-person-owner={person.is_owner}
            >
              <TableCell className="align-top">{select(person)}</TableCell>
              <TableCell className="min-w-28 align-top">
                {name(person)}
                {reasons(person)}
              </TableCell>
              {matrixActions.map((action) => (
                <TableCell key={action} className="text-center align-top">
                  {actual(person, action)}
                </TableCell>
              ))}
              <TableCell className="max-w-52 align-top text-xs break-words whitespace-normal">
                {sourceSummary(person)}
              </TableCell>
              <TableCell className="align-top">{actions(person)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function ResourcePeoplePanel({
  space,
  resource,
  draftGrants,
  savedGrants,
  onDraftChange,
  grantableByScope,
  resourceActions,
  allResourceActions,
  blocked,
  onReadBlockedChange,
}: {
  space: SpaceSummary;
  resource: PermissionResource;
  draftGrants: ScopedGrantDraft<ResourceAction>[];
  savedGrants: ResourceGrant[];
  onDraftChange: (grants: ScopedGrantDraft<ResourceAction>[]) => void;
  grantableByScope: ScopeLimits;
  resourceActions: ResourceAction[];
  allResourceActions: ResourceAction[];
  blocked: boolean;
  onReadBlockedChange: (blocked: boolean) => void;
}) {
  useLocale();
  const query = useResourcePeopleAccess(space.id, resource.kind, resource.id);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [configuring, setConfiguring] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [operationError, setOperationError] = useState("");
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const unavailable = !!query.error || !query.data || query.isFetching;
  useEffect(() => {
    onReadBlockedChange(unavailable);
  }, [onReadBlockedChange, unavailable]);
  const readBlocked = blocked || unavailable;
  const accessDenied =
    query.error instanceof ApiError && [401, 403, 404].includes(query.error.status);
  const people = accessDenied ? [] : (query.data?.items ?? []);
  const availableIds = new Set(
    people.filter((person) => !person.is_owner).map((person) => person.user_id),
  );
  const validSelection = new Set([...selected].filter((id) => availableIds.has(id)));
  const term = search.trim().toLocaleLowerCase();
  const filtered = people.filter((person) =>
    `${person.display_name} ${person.user_id}`.toLocaleLowerCase().includes(term),
  );
  const pageSize = 20;
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const shown = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const selectable = shown.filter((person) => !person.is_owner).map((person) => person.user_id);
  const allSelected = selectable.length > 0 && selectable.every((id) => validSelection.has(id));
  const partlySelected = !allSelected && selectable.some((id) => validSelection.has(id));
  const restoreFocus = () => {
    const target = dialogTrigger.current?.isConnected ? dialogTrigger.current : searchRef.current;
    target?.focus();
  };
  const fail = (reason: "protected_rules" | "unsupported_actions" | "limit") =>
    setOperationError(
      text(
        reason === "protected_rules"
          ? "protectedRules"
          : reason === "unsupported_actions"
            ? "unsupportedActions"
            : "limitExceeded",
      ),
    );
  const exportCsv = async () => {
    if (exporting || readBlocked) return;
    setExporting(true);
    setOperationError("");
    try {
      const result = await query.refetch();
      if (result.error || !result.data) throw result.error ?? new Error(text("loadError"));
      const csv = peoplePermissionsCsv({
        access: result.data,
        spaceName: space.name,
        resourceName: resource.name,
        exportedAt: new Date().toISOString(),
        labels: {
          columns: {
            spaceName: text("csvSpace"),
            spaceId: text("csvSpaceId"),
            resourceName: text("csvResource"),
            resourceId: text("csvResourceId"),
            kind: text("csvKind"),
            userName: text("csvPerson"),
            userId: text("csvPersonId"),
            owner: text("csvOwner"),
            view: t("common:settings.action.view"),
            edit: t("common:settings.action.edit"),
            delete: t("common:settings.action.delete"),
            export: t("common:settings.action.export"),
            manage: t("common:settings.action.manage"),
            actions: text("csvActions"),
            sources: text("csvSources"),
            readAt: text("csvReadAt"),
            revision: text("csvRevision"),
          },
          yes: text("yes"),
          no: text("no"),
          notSupported: text("notSupported"),
          action: (action) => t(`common:settings.action.${action}`),
          source: sourceLabel,
        },
      });
      await saveToDownloadCenter(
        csv,
        `${resource.kind}-${resource.id}-permissions.csv`,
        "text/csv;charset=utf-8",
      );
    } catch (error) {
      setOperationError(
        `${text("exportError")}${error instanceof Error ? ` · ${error.message}` : ""}`,
      );
    } finally {
      setExporting(false);
    }
  };
  return (
    <section data-slot="resource-people-panel" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">{text("title")}</h3>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            {text("description")}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={readBlocked || exporting}
          onClick={() => void exportCsv()}
        >
          {exporting ? <Spinner /> : <Download />}
          {text(exporting ? "exporting" : "exportCsv")}
        </Button>
      </div>
      <GovernanceError error={query.error} retry={() => void query.refetch()} />
      {query.isPending && <p role="status">{t("common:loading")}</p>}
      <p className="text-muted-foreground text-xs">{text("savedOnly")}</p>
      <ResourcePeopleDraftSummary
        space={space}
        savedGrants={savedGrants}
        draftGrants={draftGrants}
        people={people}
      />
      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
        <Input
          ref={searchRef}
          className="pl-9"
          aria-label={text("search")}
          placeholder={text("search")}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(0);
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Field orientation="horizontal" className="w-auto">
          <Checkbox
            id={`people-all-${resource.id}`}
            checked={allSelected || (partlySelected ? "indeterminate" : false)}
            disabled={readBlocked || !selectable.length}
            onCheckedChange={(value) =>
              setSelected((previous) => {
                const next = new Set(previous);
                for (const id of selectable) value === true ? next.add(id) : next.delete(id);
                return next;
              })
            }
          />
          <FieldLabel htmlFor={`people-all-${resource.id}`}>{text("selectAll")}</FieldLabel>
        </Field>
        <Badge variant="secondary">{text("selected", { count: validSelection.size })}</Badge>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={readBlocked || !validSelection.size}
          onClick={(event) => {
            dialogTrigger.current = event.currentTarget;
            setOperationError("");
            setConfiguring([...validSelection]);
          }}
        >
          <Shield />
          {text("adjust")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={readBlocked || !validSelection.size}
          onClick={(event) => {
            dialogTrigger.current = event.currentTarget;
            setOperationError("");
            setRemoving(true);
          }}
        >
          <Trash2 />
          {text("removeDirect")}
        </Button>
      </div>
      {operationError && (
        <Alert variant="destructive">
          <AlertDescription>{operationError}</AlertDescription>
        </Alert>
      )}
      {query.data && !shown.length ? (
        <p className="text-muted-foreground py-4 text-sm">{text("noPeople")}</p>
      ) : (
        <ResourcePeopleMatrix
          space={space}
          items={shown}
          resourceActions={resourceActions}
          selected={validSelection}
          blocked={readBlocked}
          onSelect={(id, checked) =>
            setSelected((previous) => {
              const next = new Set(previous);
              checked ? next.add(id) : next.delete(id);
              return next;
            })
          }
          onAdjust={(id, trigger) => {
            dialogTrigger.current = trigger;
            setOperationError("");
            setConfiguring([id]);
          }}
        />
      )}
      {filtered.length > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-xs">
            {text("pagination", {
              from: currentPage * pageSize + 1,
              to: Math.min((currentPage + 1) * pageSize, filtered.length),
              total: filtered.length,
            })}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              <ChevronLeft />
              {text("previous")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={currentPage === lastPage}
              onClick={() => setPage(currentPage + 1)}
            >
              {text("next")}
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
      <p className="text-muted-foreground text-xs leading-relaxed">{text("draftNotice")}</p>
      {configuring && (
        <BulkPermissionsDialog
          resource={resource}
          subjectIds={configuring}
          people={people}
          resourceActions={resourceActions}
          allResourceActions={allResourceActions}
          grantableByScope={grantableByScope}
          blocked={readBlocked || configuring.some((id) => !availableIds.has(id))}
          restoreFocus={restoreFocus}
          onClose={() => setConfiguring(null)}
          onApply={(scope, patch) => {
            if (readBlocked || configuring.some((id) => !availableIds.has(id))) return false;
            const result = applyBulkPermissionPatch({
              grants: draftGrants,
              subjectIds: configuring,
              scope,
              patch,
              grantableByScope,
              isFolder: resource.kind === "folder",
              maxGrants: 500,
            });
            if (!result.ok) {
              fail(result.reason);
              return false;
            }
            onDraftChange(result.grants);
            setConfiguring(null);
            return true;
          }}
          error={operationError}
        />
      )}
      {removing && (
        <Dialog open onOpenChange={(open) => !open && setRemoving(false)}>
          <DialogContent
            className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              restoreFocus();
            }}
          >
            <DialogHeader>
              <DialogTitle>{text("removeDirectTitle")}</DialogTitle>
              <DialogDescription>{text("removeDirectDescription")}</DialogDescription>
            </DialogHeader>
            <p className="text-sm">{text("selected", { count: validSelection.size })}</p>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {text("removeDirectHelp")}
            </p>
            {operationError && (
              <Alert variant="destructive">
                <AlertDescription>{operationError}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRemoving(false)}>
                {t("common:cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={readBlocked || !validSelection.size}
                onClick={() => {
                  if (readBlocked || !validSelection.size) return;
                  const result = revokePeopleDirectGrants({
                    grants: draftGrants,
                    subjectIds: [...validSelection],
                    grantableByScope,
                  });
                  if (!result.ok) {
                    fail(result.reason);
                    return;
                  }
                  onDraftChange(result.grants);
                  setRemoving(false);
                }}
              >
                {text("removeDirectConfirm")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

function BulkPermissionsDialog({
  resource,
  subjectIds,
  people,
  resourceActions,
  allResourceActions,
  grantableByScope,
  blocked,
  restoreFocus,
  onClose,
  onApply,
  error,
}: {
  resource: PermissionResource;
  subjectIds: string[];
  people: ResourcePersonAccess[];
  resourceActions: ResourceAction[];
  allResourceActions: ResourceAction[];
  grantableByScope: ScopeLimits;
  blocked: boolean;
  restoreFocus: () => void;
  onClose: () => void;
  onApply: (scope: GrantScope, patch: PermissionPatch) => boolean;
  error: string;
}) {
  const fieldId = useId();
  const [scope, setScope] = useState<GrantScope>(
    resource.kind === "folder" ? "self_and_descendants" : "self",
  );
  const [patch, setPatch] = useState<PermissionPatch>({});
  const [preset, setPreset] = useState<AccessPreset>("custom");
  const supported =
    resource.kind === "folder" && scope !== "self" ? allResourceActions : resourceActions;
  const grantable = supported.filter((action) => grantableByScope[scope]?.includes(action));
  const changed = Object.values(patch).some((value) => value !== "keep");
  const scopeText = (value: GrantScope) => t(`common:settings.folderPermissions.scope.${value}`);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="bg-background flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col gap-0 overflow-hidden rounded-md border p-0 shadow-lg ring-0 sm:max-w-2xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader className="shrink-0 border-b px-5 py-4">
          <DialogTitle>{text("bulkTitle")}</DialogTitle>
          <DialogDescription>{text("bulkDescription")}</DialogDescription>
          <p className="text-muted-foreground text-xs break-words">
            {subjectIds.map((id, index) => (
              <Fragment key={id}>
                {index > 0 && " · "}

                <UserRef
                  id={id}
                  name={people.find((person) => person.user_id === id)?.display_name}
                  plain
                />
              </Fragment>
            ))}
          </p>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-5">
          <FieldGroup>
            {resource.kind === "folder" && (
              <Field>
                <FieldLabel htmlFor={`${fieldId}-scope`}>
                  {t("common:settings.folderPermissions.scopeLabel")}
                </FieldLabel>
                <Select
                  value={scope}
                  onValueChange={(value) => {
                    setScope(value as GrantScope);
                    setPatch({});
                    setPreset("custom");
                  }}
                >
                  <SelectTrigger id={`${fieldId}-scope`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {(["self", "self_and_descendants", "descendants"] as const).map((value) => (
                        <SelectItem key={value} value={value}>
                          {scopeText(value)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={`${fieldId}-preset`}>
                {t("common:settings.folderPermissions.presetLabel")}
              </FieldLabel>
              <Select
                value={preset}
                onValueChange={(value) => {
                  setPreset(value as AccessPreset);
                  if (value !== "custom") {
                    const actions = presetActions(value as AccessPreset, grantable).filter(
                      (action) => action !== "export",
                    );
                    setPatch(
                      Object.fromEntries(
                        actions.map((action) => [action, "allow"]),
                      ) as PermissionPatch,
                    );
                  }
                }}
              >
                <SelectTrigger id={`${fieldId}-preset`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {(["readonly", "editable", "deletable", "custom"] as const).map((value) => (
                      <SelectItem key={value} value={value}>
                        {text(value)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
          <div className="divide-y rounded-md border">
            {supported.map((action) => (
              <Field
                key={action}
                orientation="horizontal"
                className="flex-wrap justify-between gap-2 px-3 py-2"
              >
                <FieldLabel htmlFor={`${fieldId}-${action}`} className="min-w-0 flex-1">
                  {t(`common:settings.action.${action}`)}
                </FieldLabel>
                <Select
                  value={patch[action] ?? "keep"}
                  onValueChange={(value) => {
                    setPreset("custom");
                    setPatch((previous) => ({ ...previous, [action]: value as PatchState }));
                  }}
                  disabled={blocked || !grantable.includes(action)}
                >
                  <SelectTrigger id={`${fieldId}-${action}`} className="w-40 max-w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {patchStates.map((state) => (
                        <SelectItem key={state} value={state}>
                          {text(state)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            ))}
          </div>
          {!grantable.length && (
            <p className="text-muted-foreground text-xs">
              {t("common:settings.folderPermissions.unsupportedScopeHelp")}
            </p>
          )}
          <p className="text-muted-foreground text-xs leading-relaxed">{text("draftNotice")}</p>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common:cancel")}
          </Button>
          <Button
            type="button"
            disabled={blocked || !changed}
            onClick={() => onApply(scope, patch)}
          >
            {text("apply")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
