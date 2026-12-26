"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Menu, Search } from "lucide-react";
import { useLocale } from "@/i18n/provider";
import { localizedRecordField } from "@/i18n/record-text";
import { useSpace } from "@/components/space-provider";
import { usePageTabs } from "@/components/page-tabs-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { SystemVersionLine } from "@/components/settings/system-version-line";
import { useWhoAmI } from "@/lib/hooks";
import { ee } from "@/lib/ee";
import { spaceDisplayLabel } from "@/lib/space-label";
import { settingsNavigationFor, settingsScopesFor } from "@/lib/settings-navigation";
import { settingsHref, type SettingsRoute, type SettingsScope } from "@/lib/settings-route";
import { cn } from "@/lib/utils";

export function SettingsShell({ route, children }: { route: SettingsRoute; children: ReactNode }) {
  const { t, locale } = useLocale();
  const { data: me } = useWhoAmI();
  const { spaces, current, isLoading } = useSpace();
  const { returnToWorkspace, activePath } = usePageTabs();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const scopes = settingsScopesFor(me?.role);
  const selected = spaces.find((space) => space.id === route.targetSpace);


  const performance = ee.spaceSections.performance?.useVisible(selected) ?? false;
  const spaceManage =
    me?.role === "admin" || (selected?.permissions.includes("space.manage") ?? false);
  const items = settingsNavigationFor(route.scope, me?.role, me?.tenant_id, {
    performance,
    spaceManage,
  });
  const spaceLabel = (space: (typeof spaces)[number]) => {
    const display = spaceDisplayLabel(
      { ...space, name: localizedRecordField(space, "name", locale) },
      me?.actor_id,
    );
    return display.owner ? t("common:settings.spaceWithOwner", display) : display.name;
  };
  const itemLabel = (item: (typeof items)[number]) =>
    route.scope === "spaces" && !route.targetSpace && item.section === "overview"
      ? t("common:settings.mySpaces")
      : t(item.labelKey);
  const visibleItems = items.filter(
    (item) =>

      (route.scope !== "spaces" ||
        (route.targetSpace
          ? item.section !== "member-spaces"
          : item.section === "overview" || item.section === "member-spaces")) &&
      itemLabel(item).toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale)),
  );
  const groupOrder = [
    "account",
    "workspace",
    "data",
    "access",
    "security",
    "features",
    "integrations",
    "operations",
    "maintenance",
  ];
  const groups = [...new Set(visibleItems.map((item) => item.group))].sort(
    (left, right) => groupOrder.indexOf(left) - groupOrder.indexOf(right),
  );



  useEffect(() => {
    if (
      route.scope === "spaces" &&
      route.section !== "overview" &&
      route.section !== "member-spaces" &&
      !route.targetSpace &&
      current
    ) {
      router.replace(
        settingsHref(
          { ...route, targetSpace: current.id },
          new URLSearchParams(activePath.split("?")[1]),
        ),
      );
    }
  }, [route.scope, route.section, route.targetSpace, current, router, activePath]);


  const allowedSections = items.map((item) => item.section).join(",");
  useEffect(() => {
    const allowed = allowedSections.split(",").filter(Boolean);
    if (route.scope === "platform" && allowed.length > 0 && !allowed.includes(route.section))
      router.replace(settingsHref({ scope: "platform", section: allowed[0] }));
  }, [route.scope, route.section, allowedSections, router]);

  const scopeChooser = (
    <Select
      value={route.scope}
      onValueChange={(scope) => router.push(settingsHref({ scope: scope as SettingsScope }))}
    >
      <SelectTrigger
        data-testid="settings-scope"
        aria-label={t("common:settings.scopeLabel")}
        className="h-9 w-full"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {scopes.map((scope) => (
            <SelectItem key={scope} value={scope} data-settings-scope={scope}>
              {t(`common:settings.scope.${scope}`)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
  const spaceChooser =
    route.scope === "spaces" ? (
      <Select
        value={route.targetSpace ?? "__all"}
        disabled={isLoading}
        onValueChange={(id) =>
          router.push(
            settingsHref({
              scope: "spaces",
              section: "overview",
              targetSpace: id === "__all" ? null : id,
            }),
          )
        }
      >
        <SelectTrigger
          data-testid="settings-space"
          aria-label={t("common:settings.spaceLabel")}
          className="h-9 w-full"
        >
          <SelectValue placeholder={t("common:settings.selectSpace")} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="__all">{t("common:settings.allSpaces")}</SelectItem>
            {spaces.map((space) => (
              <SelectItem key={space.id} value={space.id} data-settings-target={space.id}>
                {spaceLabel(space)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    ) : null;
  const navigation = (
    <nav
      aria-label={t("common:settings.navigation")}
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-6"
    >
      {groups.map((group) => (
        <div key={group} className="flex flex-col gap-0.5">
          <p className="text-muted-foreground mb-1 px-2 text-[10px] font-semibold tracking-wide uppercase">
            {t(`common:settings.group.${group}`)}
          </p>
          {visibleItems
            .filter((item) => item.group === group)
            .map((item) => {
              const Icon = item.icon;
              return (
                <Button
                  key={item.section}
                  variant="ghost"
                  asChild
                  className={cn(
                    "h-auto min-h-9 shrink-0 justify-start rounded-sm px-2 py-2 text-xs font-normal whitespace-normal",
                    item.section === route.section &&
                      "bg-accent text-accent-foreground font-medium",
                  )}
                >
                  <Link
                    href={settingsHref({ ...route, section: item.section })}
                    data-settings-section={item.section}
                    aria-current={item.section === route.section ? "page" : undefined}
                    onClick={() => setDrawerOpen(false)}
                  >
                    <Icon data-icon="inline-start" />
                    {itemLabel(item)}
                  </Link>
                </Button>
              );
            })}
        </div>
      ))}
      {!visibleItems.length && (
        <p className="text-muted-foreground px-2 text-xs">
          {t("common:settings.noMatchingSettings")}
        </p>
      )}
      <SystemVersionLine visible={me?.role === "admin" && me?.tenant_id === "default"} />
    </nav>
  );
  const sidebarControls = (
    <div className="flex shrink-0 flex-col gap-3 px-4 pt-5 pb-6">
      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-3.5" />
        <Input
          aria-label={t("common:settings.searchSettings")}
          placeholder={t("common:settings.searchSettings")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="h-9 pl-8 text-xs"
        />
      </div>
      {scopeChooser}
      {spaceChooser}
    </div>
  );
  const allowed = scopes.includes(route.scope);
  return (
    <div
      data-slot="settings-shell"
      className="bg-background text-foreground flex h-dvh min-h-0 w-full flex-col"
    >
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-3 md:px-5">
        <Button
          data-testid="settings-return"
          variant="ghost"
          onClick={returnToWorkspace}
          className="shrink-0 px-2 font-semibold"
          title={t("common:settings.back")}
        >
          <ArrowLeft data-icon="inline-start" />
          {t("common:settings.title")}
        </Button>
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetTrigger asChild>
            <Button
              data-testid="settings-menu"
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label={t("common:settings.navigation")}
            >
              <Menu />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="gap-0 p-0">
            <SheetHeader>
              <SheetTitle>{t("common:settings.title")}</SheetTitle>
              <SheetDescription>{t(`common:settings.scope.${route.scope}`)}</SheetDescription>
            </SheetHeader>
            {sidebarControls}
            {navigation}
            <div className="border-t p-3">
              <Button variant="ghost" onClick={returnToWorkspace}>
                <ArrowLeft data-icon="inline-start" />
                {t("common:settings.back")}
              </Button>
            </div>
          </SheetContent>
        </Sheet>
        <div className="min-w-0 flex-1 md:hidden">{scopeChooser}</div>
        <div className="hidden min-w-0 flex-1 items-center gap-2 text-sm md:flex">
          <span className="text-muted-foreground">{t(`common:settings.scope.${route.scope}`)}</span>
          {selected && (
            <>
              <span className="text-muted-foreground">/</span>
              <span className="truncate">{spaceLabel(selected)}</span>
            </>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 flex-col border-r md:flex">
          {sidebarControls}
          {navigation}
          {current && (
            <p className="text-muted-foreground border-t px-6 py-4 text-[11px] leading-relaxed">
              {t("common:settings.workspaceContext", {
                space: spaceLabel(current),
              })}
            </p>
          )}
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {route.scope === "spaces" && (
            <div className="shrink-0 border-b p-3 md:hidden">{spaceChooser}</div>
          )}
          <div
            data-slot="settings-content"
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-auto",
              route.section === "recycle"
                ? "p-3 md:p-4"
                : "px-5 py-7 md:px-8 md:py-9 lg:px-16 xl:px-28",
            )}
          >
            <div
              className={cn(
                "mx-auto flex w-full min-w-0 flex-col gap-8",
                route.section === "recycle" ? "min-h-0 flex-1" : "max-w-6xl",
              )}
            >
              {allowed ? (
                children
              ) : (
                <Alert variant="destructive">
                  <AlertTitle>{t("common:settings.platformDenied")}</AlertTitle>
                  <AlertDescription>
                    {t("common:settings.platformDeniedDescription")}
                  </AlertDescription>
                </Alert>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
