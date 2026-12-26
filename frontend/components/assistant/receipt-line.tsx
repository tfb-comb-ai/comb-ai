"use client";

import { useLocale } from "@/i18n/provider";
import { receiptLine } from "@/lib/assistant/proposal-view";
import type { Receipt } from "@/lib/assistant/receipt";


export function ReceiptLine({ receipt }: { receipt: Receipt }) {
  useLocale();
  return (
    <p className="text-muted-foreground w-full text-xs" data-slot="edit-receipt">
      {receiptLine(receipt)}
    </p>
  );
}
