"use client";






import { PageHeader } from "@/components/page-header";
import { AlertChannels } from "@/components/tasks/alert-channels";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";

export function AlertChannelSettings() {
  useLocale();
  return (
    <div className="space-y-4">
      <PageHeader title={translate("common:settings.section.alert-channels")} />
      <AlertChannels spaceId={null} />
    </div>
  );
}
