"use client";

import { History } from "@/components/icons/animated";
import { useState } from "react";

import { HistoryDialog } from "@/components/code/history-dialog";
import { useSpace } from "@/components/space-provider";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useLocale } from "@/i18n/provider";
import { activityText } from "@/lib/activity";
import { canSeeHistory } from "@/lib/publish-history";


export function NavHistory() {
  useLocale();
  const { current } = useSpace();
  const [open, setOpen] = useState(false);
  if (!canSeeHistory(current?.permissions)) return null;
  return (
    <>
      <SidebarGroup className="py-0">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip={activityText.title()}
              data-testid="nav-history"
              onClick={() => setOpen(true)}
            >
              <History />
              <span>{activityText.title()}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      {open && <HistoryDialog onClose={() => setOpen(false)} />}
    </>
  );
}
