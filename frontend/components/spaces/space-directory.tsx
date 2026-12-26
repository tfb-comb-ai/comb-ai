"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, UserRound, ArrowRight, Search, Archive } from "lucide-react";
import { Plus, Trash2 } from "@/components/icons/animated";
import { toast } from "sonner";
import { useLocale } from "@/i18n/provider";
import { localizedRecordField } from "@/i18n/record-text";
import {
  personalSpaceRelationship,
  personalSpaceRelationshipKey,
  spaceDisplayLabel,
} from "@/lib/space-label";
import { translate as t } from "@/i18n/runtime";
import { CodeValue } from "@/components/code-value";
import { uuid } from "@/lib/assistant/uuid";
import { Badge } from "@/components/ui/badge";
import { DemoBadge } from "@/components/spaces/demo-badge";
import { UserRef } from "@/components/user-ref";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
  useSpaces,
  useSpaceCapabilities,
  useSpaceIdentity,
  useSpaceWrite,
} from "@/lib/space-hooks";
import { settingsHref } from "@/lib/settings-route";
import { filterManagedSpaces } from "@/lib/space-settings-state";
import { canDeleteTeamSpace } from "@/lib/space-deletion";
import { GovernanceError } from "./governance-shared";
import { SpaceDeleteDialog } from "./space-delete-dialog";





export function SpaceDirectory({ members = false }: { members?: boolean } = {}) {
  const { locale } = useLocale();
  const router = useRouter();
  const spaces = useSpaces({ counts: true });
  const { me } = useSpaceIdentity();
  const capabilities = useSpaceCapabilities();
  const write = useSpaceWrite();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"active" | "archived" | "all">("active");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");

  const request = useRef("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const deletingSpace = spaces.data?.find((space) => space.id === deletingId);

  const [ownerBefore, ownerAfter] = t("common:settings.ownerLabel", { owner: "\u0001" }).split(
    "\u0001",
  );
  const othersPersonal = (s: { kind: string; via_admin?: boolean }) =>
    s.kind === "personal" && !!s.via_admin;
  const filtered = filterManagedSpaces(
    (spaces.data ?? []).filter((s) => othersPersonal(s) === members),
    search,
    filter,
  );
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-heading">
            {members ? t("common:settings.section.member-spaces") : t("common:settings.mySpaces")}
          </h1>
          <p className="text-muted-foreground mt-2 text-sm">
            {members ? t("host:m_1d352ec4d866") : t("common:settings.spacesDescription")}
          </p>
        </div>
        {!members && capabilities.data?.can_create_team && (
          <Button
            onClick={() => {
              request.current = uuid();
              setCreating(true);
            }}
          >
            <Plus />
            {t("common:settings.createSpace")}
          </Button>
        )}
      </div>
      <GovernanceError
        error={spaces.error ?? capabilities.error}
        retry={() => void spaces.refetch()}
      />
      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
          <Input
            aria-label={t("common:settings.searchSpaces")}
            placeholder={t("common:settings.searchSpaces")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
          <SelectTrigger className="w-full sm:w-44" aria-label={t("common:settings.spaceFilter")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["active", "archived", "all"] as const).map((value) => (
              <SelectItem key={value} value={value}>
                {t(`common:settings.filter.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {spaces.isPending && (
        <p role="status" className="text-muted-foreground">
          {t("common:loading")}
        </p>
      )}
      {spaces.data && !filtered.length && (
        <p className="text-muted-foreground rounded-md border p-8 text-center">
          {t("common:settings.noSpaces")}
        </p>
      )}
      {(["personal", "team"] as const).map((kind) => {
        const entries = filtered.filter((s) => s.kind === kind);
        if (!entries.length) return null;
        const Icon = kind === "personal" ? UserRound : Building2;
        return (
          <section key={kind} className="flex flex-col gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Icon className="size-4" />
              {t(`common:settings.${kind}Spaces`)}
            </h2>
            <div className="grid min-w-0 gap-3 lg:grid-cols-2">
              {entries.map((space) => {
                const display = spaceDisplayLabel(
                  { ...space, name: localizedRecordField(space, "name", locale) },
                  me.data?.actor_id,
                );
                const relationship = personalSpaceRelationship(space, me.data?.actor_id);
                return (
                  <Card key={space.id} className="min-w-0">
                    <CardContent className="flex min-w-0 flex-col gap-4 py-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            className="text-base font-semibold break-words hover:underline"
                            href={settingsHref({
                              scope: "spaces",
                              section: "overview",
                              targetSpace: space.id,
                            })}
                          >
                            {display.owner
                              ? t("common:settings.spaceWithOwner", display)
                              : display.name}
                          </Link>
                          <DemoBadge demo={space.demo} className="ml-2 align-middle" />
                          <p className="text-muted-foreground mt-1 text-xs break-words">
                            {ownerBefore}
                            <UserRef
                              id={space.owner_id}
                              name={space.owner_name}
                              space={space.id}
                              spacePerms={space.permissions}
                            />
                            {ownerAfter}
                          </p>
                        </div>
                        <Badge variant="outline">
                          {space.archived ? (
                            <>
                              <Archive className="mr-1 size-3" />
                              {t("common:settings.filter.archived")}
                            </>
                          ) : (
                            t(
                              space.owner_id === me.data?.actor_id
                                ? "common:settings.owner"
                                : space.via_admin
                                  ? "common:settings.adminAccess"
                                  : "common:settings.member",
                            )
                          )}
                        </Badge>
                      </div>
                      {relationship && (
                        <Badge variant="secondary" className="w-fit">
                          {t(personalSpaceRelationshipKey(relationship))}
                        </Badge>
                      )}
                      <div className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1 text-sm">
                        <span>
                          {t("common:settings.memberCount", { count: space.member_count ?? 0 })}
                        </span>
                        <span>
                          {t("common:settings.resourceCount", { count: space.resource_count ?? 0 })}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button asChild variant="outline" className="w-full sm:w-fit">
                          <Link
                            href={settingsHref({
                              scope: "spaces",
                              section: "overview",
                              targetSpace: space.id,
                            })}
                          >
                            {t("common:settings.manageSpace")}
                            <ArrowRight className="size-4" />
                          </Link>
                        </Button>
                        {canDeleteTeamSpace(space, me.data?.actor_id) && (
                          <Button
                            data-space-delete={space.id}
                            variant="destructive"
                            className="w-full sm:w-fit"
                            onClick={(event) => {
                              deleteTrigger.current = event.currentTarget;
                              setDeletingId(space.id);
                            }}
                          >
                            <Trash2 data-icon="inline-start" />
                            {t("common:settings.deleteSpace")}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>
        );
      })}
      {deletingSpace && (
        <SpaceDeleteDialog
          space={deletingSpace}
          trigger={deleteTrigger}
          onClose={() => setDeletingId(null)}
        />
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("common:settings.createSpace")}</DialogTitle>
            <DialogDescription>{t("common:settings.createSpaceDescription")}</DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const created = await write.mutateAsync({
                  method: "POST",
                  body: { kind: "team", name: name.trim(), request_id: request.current },
                });
                if (created) {
                  setCreating(false);
                  setName("");
                  toast.success(t("common:settings.saved"));
                  router.push(
                    settingsHref({ scope: "spaces", section: "overview", targetSpace: created.id }),
                  );
                }
              } catch {

              }
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="new-space-name">{t("common:settings.name")}</Label>
              <Input
                id="new-space-name"
                required
                autoFocus
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label>{t("host:m_489c0b7bbcec")}</Label>
              <CodeValue code="" />
              <p className="text-muted-foreground text-sm">{t("host:m_b4269a7e7330")}</p>
            </div>
            <GovernanceError error={write.error} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreating(false)}>
                {t("common:cancel")}
              </Button>
              <Button disabled={!name.trim() || write.isPending}>
                {t("common:settings.createSpace")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
