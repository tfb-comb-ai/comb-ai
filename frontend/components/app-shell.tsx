"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { AskAiBridge } from "@/components/assistant/ask-ai-bridge";
import { AssistantDock, AssistantDockButton } from "@/components/assistant/assistant-dock";
import { PublicationWatcher } from "@/components/code/publication-watcher";
import { CommandPalette } from "@/components/command-palette";
import { DownloadCenterButton } from "@/components/download-center-button";
import { EnvironmentBanner } from "@/components/environment-banner";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { KeepAliveRenderer } from "@/components/keep-alive";
import { PageTabs } from "@/components/page-tabs";
import { usePageTabs } from "@/components/page-tabs-provider";
import { ee } from "@/lib/ee";
import { SettingsShell } from "@/components/settings/settings-shell";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { isFullBleed } from "@/lib/nav";
import { legacySettingsRedirect, resolveSettingsRoute } from "@/lib/settings-route";
import { cn } from "@/lib/utils";


























function useScrollMemory(activePath: string) {
  const positions = useRef(new Map<string, number>());
  const current = useRef(activePath);


  const restoring = useRef(false);

  useEffect(() => {
    const onScroll = () => {
      if (!restoring.current) positions.current.set(current.current, window.scrollY);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    current.current = activePath;
    const target = positions.current.get(activePath) ?? 0;
    if (!target) return;
    restoring.current = true;
    const deadline = performance.now() + 600;
    let frame = 0;
    const tick = () => {
      window.scrollTo({ top: target });

      const settled = Math.abs(window.scrollY - target) < 2;
      if (settled || performance.now() > deadline) {
        restoring.current = false;
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      restoring.current = false;
    };
  }, [activePath]);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { activePath, refreshToken } = usePageTabs();
  const fullBleed = isFullBleed(pathname);
  const router = useRouter();
  const query = activePath.split("?")[1] ?? "";
  const settings = resolveSettingsRoute(pathname, query);

  const redirect = legacySettingsRedirect(pathname, query);
  useEffect(() => {
    if (redirect) router.replace(redirect);
  }, [redirect, router]);
  useScrollMemory(activePath);

  return (
    <SidebarProvider
      defaultOpen={false}
      hoverExpand={pathname !== "/models/edit"}
      style={{ "--sidebar-width": "15rem" } as React.CSSProperties}
    >
      {settings ? null : <AppSidebar />}
      <SidebarInset className={cn("min-w-0", (fullBleed || settings) && "h-dvh overflow-hidden")}>
        {settings ? (
          <SettingsShell route={settings}>{redirect ? null : children}</SettingsShell>
        ) : (
          <>
            {fullBleed ? null : (



              <header className="app-chrome sticky top-0 z-10 flex h-10 shrink-0 items-center gap-2 border-b px-2 backdrop-blur">
                <SidebarTrigger className="shrink-0" />
                <PageTabs />
                <div className="flex shrink-0 items-center gap-1">
                  <CommandPalette />
                  <AssistantDockButton />
                  <JobQueueButton />
                  <DownloadCenterButton />
                  <InboxButton />
                </div>
              </header>
            )}
            <EnvironmentBanner />

            <div
              data-slot="app-content"
              className={cn(




                !fullBleed && "app-content-area",
                "flex min-h-0 min-w-0 flex-1 flex-col",
                !fullBleed && "gap-6 p-4 md:p-6 lg:p-8",
              )}
            >



              <div key={refreshToken} className="contents">
                {children}
              </div>
            </div>
          </>
        )}
      </SidebarInset>

      <AssistantDock />

      <AskAiBridge />

      {ee.shell.map((Bridge, i) => (
        <Bridge key={i} />
      ))}

      <PublicationWatcher />


      <KeepAliveRenderer activePath={activePath} />
    </SidebarProvider>
  );
}
