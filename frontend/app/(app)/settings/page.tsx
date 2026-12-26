import { Suspense } from "react";
import { SettingsContent } from "@/components/settings/settings-content";
import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      <SettingsContent />
    </Suspense>
  );
}
