"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { DownloadCenterButton } from "@/components/download-center-button";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { KeepAlive } from "@/components/keep-alive";
import { PageTabs } from "@/components/page-tabs";
import { StudioWorkspace } from "@/components/studio/studio-workspace";
import { WeekDays } from "@/components/studio/week-days";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useLocale } from "@/i18n/provider";
import { tabKeyFor } from "@/lib/page-tabs";
import { st } from "@/lib/studio/text";


function StudioRoute() {
  const params = useSearchParams();
  return (
    <KeepAlive id={tabKeyFor("/", "")} className="flex min-h-0 flex-1 flex-col">
      <StudioWorkspace search={params.toString()} />
    </KeepAlive>
  );
}


export default function StudioPage() {
  useLocale();
  return (
    <section
      aria-label={st.title()}
      className="bg-background flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-2">
        <SidebarTrigger />
        <PageTabs />
        <JobQueueButton />
        <DownloadCenterButton />
        <InboxButton />
      </header>
      <WeekDays />
      <Suspense fallback={null}>
        <StudioRoute />
      </Suspense>
    </section>
  );
}
