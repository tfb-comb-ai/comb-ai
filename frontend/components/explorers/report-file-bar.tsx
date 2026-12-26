"use client";

import { ArrowLeft } from "lucide-react";
import { Sparkles } from "@/components/icons/animated";
import type { ReactNode } from "react";

import { DraftBar } from "@/components/code/draft-bar";
import { ElementSettingsButton } from "@/components/spaces/element-settings-button";
import { RequestNotice } from "@/components/code/request-notice";
import { ReportDraftBanner } from "@/components/code/report-draft-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useAskAiAvailable } from "@/lib/assistant/ask-ai-actions";
import { useCodeChange } from "@/lib/code-change";
import type { CodeResource } from "@/lib/contracts.gen";
import { t } from "@/lib/assistant/text";

export type ReportBarProps = {
  onBack: () => void;




  resource?: CodeResource;

  undeployed?: boolean;




  onAskAi?: () => void;

  extra?: ReactNode;

  settings?: { id: string; name: string };
};






export function useReportBarSlots({
  onBack,
  resource,
  undeployed = false,
  onAskAi,
  extra,
  settings,
}: ReportBarProps) {
  useLocale();
  const canAsk = useAskAiAvailable();
  const { apply, spaceId } = useCodeChange();
  const showDraftBar =
    !resource || !apply.ready || apply.inDraft.has(`${resource.kind}:${resource.code}`);
  const start = (
    <span className="flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onBack}
        aria-label={translate("host:m_5a4fb7e322ec")}
        title={translate("host:m_5a4fb7e322ec")}
        data-slot="report-back"
      >
        <ArrowLeft />
      </Button>
      {undeployed && (
        <Badge variant="outline">{translate("common:codeRepo.reports.undeployed")}</Badge>
      )}
    </span>
  );
  const end = (
    <span className="flex flex-wrap items-center gap-2">
      {extra}
      {settings && <ElementSettingsButton kind="report" id={settings.id} name={settings.name} />}
      {onAskAi && canAsk && (
        <Button variant="outline" size="sm" data-slot="ask-ai-button" onClick={onAskAi}>
          <Sparkles /> {t.askAiLabel()}
        </Button>
      )}

      {resource && apply.review && !apply.inDraft.has(`${resource.kind}:${resource.code}`) && (
        <RequestNotice spaceId={spaceId} kind={resource.kind} code={resource.code} />
      )}
      {showDraftBar && <DraftBar />}
    </span>
  );
  return { start, end };
}





export function ReportFileBar(props: ReportBarProps & { title?: string }) {
  const { start, end } = useReportBarSlots(props);
  return (
    <>
      <div
        data-slot="workspace-toolbar"
        className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-2 py-1"
      >
        {start}
        {props.title && (
          <h1 className="min-w-0 truncate text-base font-semibold" title={props.title}>
            {props.title}
          </h1>
        )}
        <span className="flex-1" />
        {end}
      </div>
      {props.resource && <ReportDraftBanner resource={props.resource} />}
    </>
  );
}


export function ReportBanner({ resource }: { resource?: CodeResource }) {
  return resource ? <ReportDraftBanner resource={resource} /> : null;
}
