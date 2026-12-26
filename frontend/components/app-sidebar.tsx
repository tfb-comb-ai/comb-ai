"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import * as React from "react";
import Link from "next/link";

import { BrandMark } from "@/components/brand/brand-mark";
import { NavHistory } from "@/components/nav-history";
import { NavMain } from "@/components/nav-main";
import { NavProblems } from "@/components/nav-problems";
import { SpaceSwitcher } from "@/components/space-switcher";
import { LanguageSwitcher } from "@/components/language-switcher";
import { AppearanceSettings } from "@/components/appearance/settings";
import { NavUser } from "@/components/nav-user";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";









export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { locale: uiLocale } = useLocale();

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>

          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip={translate("host:m_c0a6a1292900")}>
              <Link href="/" data-brand-home>
                <BrandMark size={20} className="text-sidebar-foreground" />
                <span className="truncate text-sm font-semibold">
                  {translate("host:m_c0a6a1292900")}
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SpaceSwitcher />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <NavProblems />
        <NavHistory />
        <NavMain />
      </SidebarContent>

      <SidebarFooter>
        <LanguageSwitcher />
        <AppearanceSettings />
        <NavUser />
      </SidebarFooter>



    </Sidebar>
  );
}
