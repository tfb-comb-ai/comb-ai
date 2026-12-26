"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronRightIcon } from "lucide-react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  useSidebar,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { activeHref, navFor, type NavLeaf } from "@/lib/nav";
import { useWhoAmI } from "@/lib/hooks";
import { useSpace } from "@/components/space-provider";
import { useGovernance } from "@/lib/authorization-hooks";
import { NavPins } from "@/components/report-center/pins";








function PlannedItem({ item }: { item: NavLeaf }) {
  const { locale: uiLocale } = useLocale();

  return (
    <SidebarMenuSubItem>
      <Tooltip>
        <TooltipTrigger asChild>
          <SidebarMenuSubButton
            asChild
            className="text-muted-foreground hover:text-muted-foreground active:text-muted-foreground cursor-not-allowed hover:bg-transparent active:bg-transparent aria-disabled:pointer-events-auto"
          >
            <span role="link" aria-disabled="true" data-nav={item.key}>
              <item.icon className="size-4 shrink-0" />
              <span>{localizedRecordField(item, "label", uiLocale)}</span>
              <span className="ml-auto text-[10px]">{translate("host:m_1a462d56add8")}</span>
            </span>
          </SidebarMenuSubButton>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-64">
          {item.note}
        </TooltipContent>
      </Tooltip>
    </SidebarMenuSubItem>
  );
}


const SINGLE_LINK_SECTIONS = new Set(["settings", "portal"]);

export function NavMain() {
  const { locale: uiLocale } = useLocale();

  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile, state, isMobile, setOpen } = useSidebar();
  const { data, isLoading } = useWhoAmI();
  const { current } = useSpace();
  const resources = useGovernance(current?.id ?? "", "resources", !!current);
  const active = activeHref(pathname);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const section = navFor(
      data?.role,
      current?.permissions,
      resources.data?.items,
      current?.id,
    ).find((s) => s.items.some((i) => i.href === active));
    if (section) setExpanded((previous) => ({ ...previous, [section.key]: true }));
  }, [active, data?.role, current?.permissions, current?.id, resources.data?.items]);

  if (isLoading) {
    return (
      <SidebarGroup>
        <SidebarMenu>
          {Array.from({ length: 4 }).map((_, i) => (
            <SidebarMenuItem key={i}>
              <Skeleton className="h-8 w-full" />
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
    );
  }

  return (
    <SidebarGroup>
      <SidebarMenu>
        {navFor(data?.role, current?.permissions, resources.data?.items, current?.id).map(
          (section) => {

            const open = section.items.some((item) => item.href === active);
            if (SINGLE_LINK_SECTIONS.has(section.key)) {
              const item = section.items[0];
              return (
                <SidebarMenuItem key={section.key}>
                  <SidebarMenuButton asChild tooltip={section.label} isActive={open}>
                    <Link href={item.href!} onClick={() => setOpenMobile(false)}>
                      <section.icon />
                      <span>{localizedRecordField(item, "label", uiLocale)}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            }
            return (
              <Collapsible
                key={section.key}
                asChild
                open={expanded[section.key] ?? open}
                onOpenChange={(value) =>
                  setExpanded((previous) => ({ ...previous, [section.key]: value }))
                }
                className="group/collapsible"
              >
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton
                      tooltip={section.label}
                      isActive={open}
                      onClick={() => {

                        if (section.key === "studio" && pathname !== "/") router.push("/");



                        if (!isMobile && state === "collapsed") {
                          setOpen(true);
                          setExpanded((previous) => ({ ...previous, [section.key]: true }));
                        }
                      }}
                    >
                      <section.icon />
                      <span>{localizedRecordField(section, "label", uiLocale)}</span>
                      <ChevronRightIcon className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>

                  <CollapsibleContent className="data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down overflow-hidden">
                    <SidebarMenuSub>
                      {section.items.map((item) =>
                        item.href === "/" && section.key === "studio" ? null : item.status ===
                          "planned" ? (
                          <PlannedItem key={item.key} item={item} />
                        ) : (
                          <Fragment key={item.key}>
                            <SidebarMenuSubItem>
                              <SidebarMenuSubButton asChild isActive={item.href === active}>
                                <Link
                                  href={item.href!}
                                  data-nav={item.key}
                                  onClick={() => setOpenMobile(false)}
                                >
                                  <item.icon className="size-4 shrink-0" />
                                  <span>{localizedRecordField(item, "label", uiLocale)}</span>
                                </Link>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>

                            {item.key === "reports" ? <NavPins /> : null}
                          </Fragment>
                        ),
                      )}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>
            );
          },
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}
