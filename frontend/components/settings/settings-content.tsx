"use client";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { resolveSettingsRoute } from "@/lib/settings-route";
import { Skeleton } from "@/components/ui/skeleton";
import { AccountAppearanceSettings, AccountLanguageSettings } from "./account-preferences";

const loading = () => <Skeleton className="h-40 w-full" />;
const Profile = dynamic(
  () => import("@/components/settings/account-profile").then((module) => module.ProfileSettings),
  { loading },
);
const Variables = dynamic(
  () =>
    import("@/components/settings/variable-settings").then((module) => module.VariablesSettings),
  { loading },
);
const McpCalls = dynamic(
  () => import("@/components/settings/mcp-call-settings").then((module) => module.McpCallSettings),
  { loading },
);
const Spaces = dynamic(() => import("@/app/(app)/settings/spaces/page"), { loading });
const Users = dynamic(() => import("@/app/(app)/settings/users/page"), { loading });
const Providers = dynamic(() => import("@/app/(app)/admin/providers/page"), { loading });
const Outbound = dynamic(() => import("@/app/(app)/settings/outbound/page"), { loading });
const Ai = dynamic(() => import("@/app/(app)/settings/ai-provider/page"), { loading });
const Connections = dynamic(() => import("@/app/(app)/admin/connections/page"), { loading });
const Credentials = dynamic(() => import("@/app/(app)/admin/credentials/page"), { loading });
const Clients = dynamic(() => import("@/app/(app)/admin/clients/page"), { loading });
const Capabilities = dynamic(() => import("@/app/(app)/admin/capabilities/page"), { loading });
const Storage = dynamic(() => import("@/app/(app)/admin/storage/page"), { loading });
const Timezone = dynamic(() => import("@/app/(app)/settings/timezone/page"), { loading });
const Branding = dynamic(() => import("@/app/(app)/settings/branding/page"), { loading });
const Analytics = dynamic(
  () =>
    import("@/components/settings/analytics-settings").then((module) => module.AnalyticsSettings),
  { loading },
);
const License = dynamic(() => import("@/app/(app)/settings/license/page"), { loading });
const ErrorLogs = dynamic(
  () =>
    import("@/components/settings/error-log-settings").then((module) => module.ErrorLogSettings),
  { loading },
);
const SystemLogs = dynamic(
  () =>
    import("@/components/settings/system-log-settings").then((module) => module.SystemLogSettings),
  { loading },
);
const AlertChannels = dynamic(
  () =>
    import("@/components/settings/alert-channel-settings").then(
      (module) => module.AlertChannelSettings,
    ),
  { loading },
);
const Cube = dynamic(() => import("@/app/(app)/settings/cube-inspector/page"), { loading });
const SemanticServer = dynamic(() => import("@/components/semantic-server/semantic-server-page"), {
  loading,
});
const Drivers = dynamic(() => import("@/components/drivers/drivers-page"), { loading });
const Recycle = dynamic(
  () => import("@/components/recycle/workspace").then((module) => module.RecycleWorkspace),
  { loading },
);

export function SettingsContent() {
  const pathname = usePathname();
  const search = useSearchParams();
  const route = resolveSettingsRoute(pathname, search.toString())!;
  if (route.scope === "spaces") return <Spaces />;
  if (route.scope === "account") {
    if (route.section === "appearance") return <AccountAppearanceSettings />;
    if (route.section === "language") return <AccountLanguageSettings />;
    if (route.section === "variables") return <Variables key="personal" scope="personal" />;
    if (route.section === "mcp-calls") return <McpCalls mode="mine" />;
    return (
      <Profile key={route.section} section={route.section as "profile" | "login" | "tokens"} />
    );
  }
  switch (route.section) {
    case "users":
      return <Users />;
    case "providers":
      return <Providers />;
    case "outbound":
      return <Outbound />;
    case "ai":
      return <Ai />;
    case "connections":
      return <Connections scope="platform" />;
    case "credentials":
      return <Credentials scope="platform" />;
    case "clients":
      return <Clients />;
    case "capabilities":
      return <Capabilities />;
    case "storage":
      return <Storage />;
    case "timezone":
      return <Timezone />;
    case "branding":
      return <Branding />;
    case "analytics":
      return <Analytics />;
    case "license":
      return <License />;
    case "system-variables":
      return <Variables key="system" scope="system" />;
    case "cube":
      return <Cube />;
    case "semantic-server":
      return <SemanticServer />;
    case "drivers":
      return <Drivers />;
    case "error-logs":
      return <ErrorLogs />;
    case "system-logs":
      return <SystemLogs />;
    case "alert-channels":
      return <AlertChannels />;
    case "recycle":
      return <Recycle scope="platform" />;
    case "mcp-calls":
      return <McpCalls mode="manage" />;
    default:
      return <Users />;
  }
}
