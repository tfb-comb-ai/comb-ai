"use client";






import { useQueryClient } from "@tanstack/react-query";
import { Download } from "@/components/icons/animated";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ExportWizard } from "@/components/data-factory/export-dialog";
import { FactoryImportDialog } from "@/components/data-factory/import-dialog";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useCodeRepo } from "@/lib/code-change";
import { useCanBindRowPolicies } from "@/lib/row-policy-hooks";
import type { FactoryExportItem, FactoryExportResource } from "@/lib/contracts.gen";
import { DOWNLOADS_KEY } from "@/lib/download-center";
import { exportPackage, exportTitle, type ExportData } from "@/lib/factory-migration";
import { useSingleFlight } from "@/lib/single-flight";

const labels = {
  get report() {
    return translate("host:m_902b4f14042a");
  },
  get chart() {
    return translate("host:m_8cb443ab8379");
  },
  get dashboard() {
    return translate("host:m_0072da457a09");
  },
  get dataapp() {
    return translate("host:m_78e74838ab3d");
  },
  get graphic() {
    return translate("host:m_999a7229a7f5");
  },
  get perspective() {
    return translate("host:m_b2c47bafe303");
  },
  get table() {
    return translate("host:m_73700494331f");
  },
  get collection() {
    return translate("host:m_bc51fb4e2e35");
  },
  get model() {
    return translate("host:m_0dcd014156b8");
  },
};

export function ReportTransfer({
  spaceId,
  archived,
  onImported,
}: {
  spaceId: string;
  archived: boolean;
  onImported: () => void;
}) {
  useLocale();
  const router = useRouter();
  const cache = useQueryClient();
  const codeRepo = useCodeRepo();
  const canBindRowPolicies = useCanBindRowPolicies(spaceId, codeRepo.level);
  const [exporting, setExporting] = useState(false);
  const exportOnce = useSingleFlight();

  async function submit(
    items: FactoryExportItem[],
    deploymentId: string | undefined,
    data: ExportData,
    picked: FactoryExportResource[],
  ) {
    try {
      const item = await exportPackage(
        spaceId,
        items,

        exportTitle(
          picked.map((r) => r.name || r.code),
          new Date(),
          "reports",
        ),
        deploymentId,
        data,
      );
      void cache.invalidateQueries({ queryKey: DOWNLOADS_KEY });
      toast.success(translate("common:downloads.queued", { title: item.title }), {
        description: translate("common:downloads.queuedHint"),
        action: {
          label: translate("common:downloads.viewAll"),
          onClick: () => router.push("/downloads"),
        },
      });
      setExporting(false);
    } catch (e) {
      toast.error(translate("host:m_6e4445df6957"), {
        description: e instanceof Error ? e.message : translate("host:m_4af4331eb2a6"),
      });
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setExporting(true)}>
        <Download /> {translate("host:m_d2fcdde81f06")}
      </Button>
      <FactoryImportDialog
        spaceId={spaceId}
        disabled={!codeRepo.canEdit || archived}
        existing={new Set()}
        labels={labels}
        canSkipRowPolicy={canBindRowPolicies}
        onImported={onImported}
      />
      <ExportWizard
        spaceId={spaceId}
        open={exporting}
        onOpenChange={setExporting}
        initial={new Set()}
        labels={labels}
        only={(resource) => resource.kind === "report"}
        onExport={(items, deploymentId, data, picked) =>
          void exportOnce(() => submit(items, deploymentId, data, picked))
        }
      />
    </>
  );
}
