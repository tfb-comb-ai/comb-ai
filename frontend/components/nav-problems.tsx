"use client";

import { TriangleAlert } from "lucide-react";
import { useState } from "react";

import { ProblemsDialog } from "@/components/problems/problems-dialog";
import { useSpace } from "@/components/space-provider";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useLocale } from "@/i18n/provider";
import { useCodeRepo } from "@/lib/code-change";
import { text, useProblems } from "@/lib/problems";





export function NavProblems() {
  useLocale();
  const { current } = useSpace();
  const problems = useProblems(current?.id ?? "", !!current);
  const [open, setOpen] = useState(false);

  const { canEdit } = useCodeRepo();
  const count = (problems.data?.problems.length ?? 0) + (problems.data?.access?.length ?? 0);

  return (
    <>
      {count > 0 && (
        <SidebarGroup className="pb-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={text.count(count)}
                aria-label={text.count(count)}
                data-testid="nav-problems"
                onClick={() => setOpen(true)}
              >
                <TriangleAlert />
                <span>{text.title()}</span>
              </SidebarMenuButton>
              <SidebarMenuBadge>{count > 99 ? "99+" : count}</SidebarMenuBadge>

              <span
                aria-hidden
                className="bg-destructive pointer-events-none absolute top-0 right-0 hidden min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-4 text-white group-data-[collapsible=icon]:flex"
              >
                {count > 99 ? "99+" : count}
              </span>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      )}
      {open && <ProblemsDialog canEdit={canEdit} onClose={() => setOpen(false)} />}
    </>
  );
}
