"use client";




import { Settings2 } from "lucide-react";
import { useRef, useState } from "react";
import { useLocale } from "@/i18n/provider";
import { translate as t } from "@/i18n/runtime";
import { Button } from "@/components/ui/button";
import { useSpace } from "@/components/space-provider";
import type { ResourceSummary, SpaceSummary } from "@/lib/contracts.gen";
import { ResourceAccessDialog } from "./resource-access";

export function ElementSettingsButton({
  space,
  kind,
  id,
  name,
  compact = false,
}: {

  space?: SpaceSummary;
  kind: ResourceSummary["kind"];
  id: string;
  name: string;

  compact?: boolean;
}) {
  useLocale();
  const current = useSpace().current;
  const target = space ?? current;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!target || !id) return null;
  const label = t("common:settings.elementSettings");
  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        size={compact ? "icon-sm" : "sm"}
        data-slot="element-settings"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <Settings2 />
        {!compact && label}
      </Button>
      {open && (
        <ResourceAccessDialog
          space={target}
          resource={{ kind, id, name }}
          onClose={() => setOpen(false)}
          onRestoreFocus={() => trigger.current?.focus()}
        />
      )}
    </>
  );
}
