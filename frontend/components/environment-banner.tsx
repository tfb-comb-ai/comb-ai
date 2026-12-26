"use client";

import { FlaskConical } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { setViewingEnvironment, type ViewingEnvironment, viewingEnvironment } from "@/lib/api";





export function EnvironmentBanner() {
  useLocale();

  const [viewing, setViewing] = useState<ViewingEnvironment | null>(null);
  useEffect(() => setViewing(viewingEnvironment()), []);
  if (!viewing) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs"
    >
      <FlaskConical className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        {translate("common:environmentBanner.viewing", {
          space: viewing.spaceName,
          name: viewing.name,
        })}
      </span>
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          setViewingEnvironment(null);
          window.location.reload();
        }}
      >
        {translate("common:environmentBanner.back")}
      </Button>
    </div>
  );
}
