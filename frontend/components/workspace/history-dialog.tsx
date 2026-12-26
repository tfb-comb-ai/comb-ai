"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
export function HistoryDialog({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="history-dialog flex h-[85dvh] w-[96vw] flex-col overflow-hidden sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>{translate("host:m_37cdec47bd12")}</DialogTitle>
          <DialogDescription>{translate("host:m_9d214d05fd85")}</DialogDescription>
        </DialogHeader>
        <div className="history-content min-h-0 flex-1 overflow-auto">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
