"use client";
import { Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { VariablesSettings } from "@/components/settings/variable-settings";
import { resolveSettingsRoute } from "@/lib/settings-route";
import { Skeleton } from "@/components/ui/skeleton";
function VariablesRoute() {
  const route = resolveSettingsRoute(usePathname(), useSearchParams().toString())!;
  const scope =
    route.scope === "platform" ? "system" : route.scope === "spaces" ? "space" : "personal";
  return (
    <VariablesSettings
      key={`${scope}/${route.targetSpace}`}
      scope={scope}
      spaceId={route.targetSpace ?? undefined}
    />
  );
}
export default function VariablesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <VariablesRoute />
    </Suspense>
  );
}
