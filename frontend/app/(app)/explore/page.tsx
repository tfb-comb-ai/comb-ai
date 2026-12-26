"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";


import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { DownloadCenterButton } from "@/components/download-center-button";
import { AssistantDockButton } from "@/components/assistant/assistant-dock";
import { InboxButton } from "@/components/inbox-button";
import { JobQueueButton } from "@/components/job-queue-button";
import { ExploreQuerySheet } from "@/components/model-access/explore-query-sheet";
import { KeepAlive } from "@/components/keep-alive";
import { PageTabs } from "@/components/page-tabs";
import { useSpace } from "@/components/space-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { tabKeyFor } from "@/lib/page-tabs";
import { useAssistantContext } from "@/lib/assistant/context-registry";
import {
  isLightdashRuntimeSupported,
  LightdashExplorer,
  useExploreQuery,
} from "@/lightdash/adapter";

function Explorer() {
  const { locale: uiLocale } = useLocale();

  const params = useSearchParams();
  const { current, isLoading } = useSpace();

  const modelCode = params.get("model");
  const viewCode = params.get("view");
  useAssistantContext(
    modelCode ? { kind: "semantic_model", id: modelCode, label: modelCode } : null,
  );

  const query = useExploreQuery(modelCode ?? "", viewCode ?? "");
  useAssistantContext(
    modelCode && viewCode
      ? {
          kind: "view",
          id: `${modelCode}.${viewCode}`,
          label: viewCode,
          ...(query ? { query: query as unknown as Record<string, unknown> } : {}),
        }
      : null,
  );
  if (!isLightdashRuntimeSupported())
    return (
      <Alert className="m-4 w-auto">
        <AlertDescription>
          {" "}
          {translate("host:m_40f5ad66996a")}{" "}
          <Link className="underline" href="/settings/cube-inspector">
            {" "}
            {translate("host:m_277cd37cb8a4")}{" "}
          </Link>{" "}
          {translate("host:m_0661ce1e37bc")}{" "}
        </AlertDescription>
      </Alert>
    );
  if (isLoading) return <p className="p-4">{translate("host:m_c46dadc1cba5")}</p>;
  if (!current) return <p className="p-4">{translate("host:m_f0118535e885")}</p>;

  return (
    <KeepAlive id={tabKeyFor("/explore", params.toString())}>
      <LightdashExplorer
        key={current.id}
        space={current}
        model={params.get("model") ?? undefined}
        view={params.get("view") ?? undefined}

        explore={params.get("explore") ?? undefined}
        handoff={params.get("handoff") ?? undefined}
      />
    </KeepAlive>
  );
}

export default function ExplorePage() {
  const { locale: uiLocale } = useLocale();

  return (
    <section
      aria-label={translate("host:m_590a4e600ccb")}
      className="bg-background flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-2">
        <SidebarTrigger className="size-8" />
        <PageTabs />
        <div className="flex shrink-0 items-center gap-1">
          <ExploreQuerySheet />
          <AssistantDockButton />
          <JobQueueButton />
          <DownloadCenterButton />
          <InboxButton />
        </div>
      </header>
      <Suspense fallback={<p className="p-4">{translate("host:m_21bd738e0d71")}</p>}>
        <Explorer />
      </Suspense>
    </section>
  );
}
