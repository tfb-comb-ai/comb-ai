"use client";

import { Copy } from "@/components/icons/animated";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { translate } from "@/i18n/runtime";





export function CopyForAdmin({ text, label }: { text: string; label: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        navigator.clipboard
          ?.writeText(text)
          .then(() => toast.success(translate("host:m_8f6f8d979c98")))
          .catch(() => toast.error(text));
      }}
    >
      <Copy /> {label}
    </Button>
  );
}
