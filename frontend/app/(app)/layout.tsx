import { AppShell } from "@/components/app-shell";
import { AnalyticsLoader } from "@/components/analytics-loader";
import { AuthGuard } from "@/components/auth-guard";
import { SaveConflictHost } from "@/components/code/save-conflict-host";
import { ApplyHost } from "@/components/code/apply-host";
import { ConfirmHost } from "@/components/confirm-host";
import { PageTabsProvider } from "@/components/page-tabs-provider";
import { SpaceLinkGate } from "@/components/space-link-gate";
import { SpaceProvider } from "@/components/space-provider";
import { TimezoneSync } from "@/components/timezone-sync";
import { PageOpeningLinkSync } from "@/components/page-opening-provider";





export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>

      <AnalyticsLoader />
      <TimezoneSync>

        <SpaceProvider>
          <PageOpeningLinkSync />
          <PageTabsProvider>
            <AppShell>

              <SpaceLinkGate>{children}</SpaceLinkGate>
            </AppShell>

            <ConfirmHost />

            <SaveConflictHost />

            <ApplyHost />
          </PageTabsProvider>
        </SpaceProvider>
      </TimezoneSync>
    </AuthGuard>
  );
}
