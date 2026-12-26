"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { Database, FileCode, FileSpreadsheet, CalendarRange, Terminal, Lock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SOURCE_KIND_OPTIONS, type SelectableSourceKind } from "@/lib/dataset-collection-form";

const ICON: Record<string, typeof Database> = {
  sql: Terminal,
  python: FileCode,
  upload: FileSpreadsheet,
  date_table: CalendarRange,
  connection_table: Database,
  workflow_output: Database,
};


const BLURB: Record<string, string> = {
  sql: "从数据源和平台数据表里查一段出来。左边挑表，右边写 SQL，跑通了再存进数据集。",
  get upload() {
    return translate("host:m_bffa1b9b9812");
  },
  get date_table() {
    return translate("host:m_486a93fefa35");
  },
  get python() {
    return translate("common:codeRepo.datasetEditor.python.blurb");
  },
};








export function AddDataDialog({
  open,
  onOpenChange,
  onPick,
  canUpload = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (kind: SelectableSourceKind) => void;
  canUpload?: boolean;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{translate("host:m_2018233a8876")}</DialogTitle>
          <DialogDescription>{translate("host:m_b542d201ff1e")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {SOURCE_KIND_OPTIONS.map((option) => {
            const Icon = ICON[option.kind] ?? Database;
            const blocked = option.disabled || (option.kind === "upload" && !canUpload);
            return (
              <button
                key={option.kind}
                type="button"
                disabled={blocked}


                className="hover:bg-accent flex items-start gap-3 rounded-lg border p-3 text-left disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
                onClick={() => {
                  onPick(option.kind as SelectableSourceKind);
                  onOpenChange(false);
                }}
              >
                {blocked ? (
                  <Lock className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                ) : (
                  <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                )}
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {localizedRecordField(option, "label", uiLocale)}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    {option.kind === "upload" && !canUpload
                      ? translate("common:codeRepo.change.readOnly")
                      : (option.reason ?? BLURB[option.kind] ?? "")}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
