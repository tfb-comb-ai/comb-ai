"use client";

import { t } from "@/lib/assistant/edit-text";





export function UnclearNotice() {
  return (
    <p className="text-warning-foreground text-xs" data-slot="proposal-unclear">
      {t.unclearHint()}
    </p>
  );
}
