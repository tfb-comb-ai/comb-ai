"use client";

import { Alert } from "@mantine/core";
import { useParams } from "react-router";
import { useLocale } from "@/i18n/provider";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { useExplore } from "../../frontend/hooks/useExplore";
import NativeExplorerPage from "../../frontend/pages/Explorer";
import { queryDataReady } from "../query-readiness";
import { isPreviewExplore } from "../preview";


export default function ExplorerPage() {
  const { tableId } = useParams<{ tableId?: string }>();
  const { data } = useExplore(tableId, { onError: () => {} });
  const { t } = useLocale();

  usePageTabTitle(
    isPreviewExplore(tableId)
      ? undefined
      : tableId
        ? (data?.label ?? data?.name)
        : t("host:m_590a4e600ccb"),
  );
  return (
    <>
      {!queryDataReady(data) && (
        <Alert
          color="yellow"
          radius={0}
          role="status"
          title={t("lightdash:query_data_not_ready_title")}
          data-testid="explore-data-not-ready"
        >
          {t("lightdash:query_data_not_ready_message")}
        </Alert>
      )}
      <NativeExplorerPage />
    </>
  );
}
