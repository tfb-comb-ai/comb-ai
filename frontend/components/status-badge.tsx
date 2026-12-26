"use client";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";







const STYLES: Record<string, { label: string; className: string }> = {
  success: {
    get label() {
      return translate("host:m_053461ce86d2");
    },
    className: "border-transparent bg-success/12 text-success-foreground",
  },
  ready: {
    get label() {
      return translate("host:m_4d99c976beb8");
    },
    className: "border-transparent bg-success/12 text-success-foreground",
  },
  available: {
    get label() {
      return translate("host:m_4d99c976beb8");
    },
    className: "border-transparent bg-success/12 text-success-foreground",
  },
  failed: {
    get label() {
      return translate("host:m_28384d7afd2e");
    },
    className: "border-transparent bg-destructive/12 text-destructive",
  },


  unavailable: {
    get label() {
      return translate("host:m_460b3574e4bd");
    },
    className: "border-transparent bg-destructive/12 text-destructive",
  },
  skipped: {
    get label() {
      return translate("host:m_71e95b289aad");
    },
    className: "",
  },

  cancelled: {
    get label() {
      return translate("host:m_f006455e3baf");
    },
    className: "text-muted-foreground",
  },
  queued: {
    get label() {
      return translate("host:m_d6f766f2adf5");
    },
    className: "text-muted-foreground",
  },
  building: {
    get label() {
      return translate("host:m_ffc0c5844cc9");
    },
    className: "border-transparent bg-primary/12 text-primary",
  },
  running: {
    get label() {
      return translate("host:m_dc9591e56d50");
    },
    className: "border-transparent bg-primary/12 text-primary",
  },

  waiting: {
    get label() {
      return translate("host:m_2f212692f423");
    },
    className: "border-transparent bg-primary/8 text-primary",
  },
  expired: {
    get label() {
      return translate("host:m_2fe0e3339ac4");
    },
    className: "text-muted-foreground",
  },
};

export function StatusBadge({
  status,
  className,
  children,
}: {
  status: string;
  className?: string;

  children?: React.ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  const style = STYLES[status];
  return (
    <Badge variant="outline" className={cn("rounded-sm font-normal", style?.className, className)}>
      {children ?? style?.label ?? status}
    </Badge>
  );
}
