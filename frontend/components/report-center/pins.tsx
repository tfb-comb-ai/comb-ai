"use client";

import { Pin } from "lucide-react";
import Link from "next/link";

import { SidebarMenuSubButton, SidebarMenuSubItem, useSidebar } from "@/components/ui/sidebar";
import { itemHref, usePortalHome } from "@/lib/portal";

export function NavPins() {
  const home = usePortalHome();
  const { setOpenMobile } = useSidebar();
  return (home.data?.pinned ?? []).map(({ node }) => (
    <SidebarMenuSubItem key={node.id}>
      <SidebarMenuSubButton asChild size="sm" className="pl-6">
        <Link href={itemHref(node.id)} data-nav-pin={node.id} onClick={() => setOpenMobile(false)}>
          <Pin className="size-3 shrink-0 opacity-60" />
          <span className="truncate">{node.title}</span>
        </Link>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  ));
}
