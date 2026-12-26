"use client";
import { localizedRecordField } from "@/i18n/record-text";
import { DemoBadge } from "@/components/spaces/demo-badge";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";









import Link from "next/link";
import { ChevronsUpDown, Settings2, User, Users } from "lucide-react";
import { Plus } from "@/components/icons/animated";

import { usePageTabs } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { settingsHref } from "@/lib/settings-route";
import { useSpaceIdentity } from "@/lib/space-hooks";
import {
  personalSpaceRelationship,
  personalSpaceRelationshipKey,
  spaceDisplayLabel,
} from "@/lib/space-label";

export function SpaceSwitcher() {
  const { locale: uiLocale } = useLocale();

  const { spaces, current, isLoading } = useSpace();
  const { me } = useSpaceIdentity();
  const actorId = me.data?.actor_id;
  const label = (space: NonNullable<typeof current>) => {
    const value = spaceDisplayLabel(
      { ...space, name: localizedRecordField(space, "name", uiLocale) },
      actorId,
    );
    return value.owner ? translate("common:settings.spaceWithOwner", value) : value.name;
  };

  const { switchSpace } = usePageTabs();
  const { isMobile, holdHover } = useSidebar();

  if (isLoading && !current) {
    return (
      <SidebarMenuButton size="lg" className="pointer-events-none">
        <Skeleton className="size-8 shrink-0 rounded-md" />
        <Skeleton className="h-4 flex-1" />
      </SidebarMenuButton>
    );
  }


  const personal = spaces.filter((s) => s.kind === "personal" && !s.via_admin);
  const teams = spaces.filter((s) => s.kind === "team");
  const Icon = current?.kind === "team" ? Users : User;

  const personalItem = (space: (typeof spaces)[number]) => (
    <DropdownMenuItem key={space.id} onSelect={() => switchSpace(space.id)}>
      <User />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label(space)}</span>
        <span className="text-muted-foreground block text-xs">
          {translate(
            personalSpaceRelationshipKey(personalSpaceRelationship(space, actorId) ?? "own"),
          )}
        </span>
      </span>
      {space.id === current?.id ? (
        <span className="text-xs">{translate("host:m_cb62ebd689ee")}</span>
      ) : null}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu onOpenChange={holdHover}>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg">
          <div className="bg-sidebar-primary text-sidebar-primary-foreground flex aspect-square size-8 shrink-0 items-center justify-center rounded-md shadow-[inset_0_1px_0_oklch(1_0_0/35%),0_1px_2px_oklch(0_0_0/30%)]">
            <Icon className="size-4" />
          </div>
          <div className="grid flex-1 text-left leading-tight">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-sm font-semibold">
                {current ? label(current) : translate("host:m_1f1fb89bc7c2")}
              </span>
              <DemoBadge demo={current?.demo} className="h-4 px-1 text-[10px]" />
            </span>

            <span className="text-muted-foreground truncate text-xs">
              {current?.kind === "team"
                ? translate("host:m_2714df648cbd")
                : current
                  ? translate(
                      personalSpaceRelationshipKey(
                        personalSpaceRelationship(current, actorId) ?? "own",
                      ),
                    )
                  : ""}
            </span>
          </div>
          <ChevronsUpDown className="ml-auto size-4 shrink-0 opacity-60" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side={isMobile ? "bottom" : "right"}
        className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
      >
        <DropdownMenuLabel className="text-muted-foreground text-xs">
          {translate("host:m_51fcaa8035fc")}
        </DropdownMenuLabel>
        {personal.map(personalItem)}

        <DropdownMenuLabel className="text-muted-foreground text-xs">
          {translate("host:m_2714df648cbd")}
        </DropdownMenuLabel>
        {teams.length === 0 ? (
          <p className="text-muted-foreground px-2 py-1.5 text-xs">
            {translate("host:m_c219ea2cea89")}
          </p>
        ) : (
          teams.map((space) => (
            <DropdownMenuItem key={space.id} onSelect={() => switchSpace(space.id)}>
              <Users />
              <span className="flex-1 truncate">
                {localizedRecordField(space, "name", uiLocale)}
              </span>
              <DemoBadge demo={space.demo} />
              {space.via_admin ? (
                <span className="text-muted-foreground text-xs">
                  {translate("common:settings.adminAccess")}
                </span>
              ) : null}
              {space.archived ? (
                <span className="text-muted-foreground text-xs">
                  {translate("host:m_82395d423099")}
                </span>
              ) : null}
              {space.id === current?.id ? (
                <span className="text-xs">{translate("host:m_cb62ebd689ee")}</span>
              ) : null}
            </DropdownMenuItem>
          ))
        )}

        <DropdownMenuSeparator />
        {current && (
          <DropdownMenuItem asChild>
            <Link
              href={settingsHref({ scope: "spaces", section: "overview", targetSpace: current.id })}
            >
              <Settings2 />
              {translate("common:settings.currentSpace")}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link href={settingsHref({ scope: "spaces", section: "overview" })}>
            <Plus /> {translate("host:m_36fdb959bfc8")}{" "}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
