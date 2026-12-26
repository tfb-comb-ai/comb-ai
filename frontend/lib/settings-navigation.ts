import type { LucideIcon } from "lucide-react";
import {
  BellRing,
  Braces,
  Bug,
  Cable,
  ChartLine,
  CircleUser,
  Database,
  FolderTree,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Languages,
  Layers,
  LockKeyhole,
  Network,
  Palette,
  Plug,
  Puzzle,
  ScrollText,
  SearchCode,
  Server,
  Settings2,
  BadgeCheck,
  Shapes,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCog,
  Users,
  UsersRound,
} from "lucide-react";
import { SETTINGS_SECTIONS, type SettingsScope } from "./settings-route";

export type SettingsNavItem = {
  section: string;
  labelKey: string;
  icon: LucideIcon;
  group: string;
};
const groups: Record<SettingsScope, Record<string, string>> = {
  account: {
    profile: "account",
    variables: "account",
    login: "security",
    tokens: "security",
    "mcp-calls": "security",
  },
  spaces: {
    overview: "workspace",
    "member-spaces": "workspace",
    general: "workspace",
    "folders-domains": "workspace",
    connections: "data",
    variables: "data",
    credentials: "data",
    members: "access",
    roles: "access",
    groups: "access",
    resources: "access",
    "row-policy": "access",
    recycle: "maintenance",
    performance: "maintenance",
    "mcp-calls": "maintenance",
  },
  platform: {
    users: "security",
    providers: "security",
    outbound: "security",
    ai: "features",
    capabilities: "features",
    connections: "integrations",
    credentials: "integrations",
    clients: "integrations",
    storage: "operations",
    timezone: "operations",
    branding: "operations",
    analytics: "integrations",
    license: "operations",
    "system-variables": "operations",
    cube: "operations",
    "semantic-server": "operations",
    drivers: "operations",
    "error-logs": "operations",
    "system-logs": "operations",
    "mcp-calls": "operations",
    "alert-channels": "operations",
    recycle: "operations",
  },
};
const icons: Record<string, LucideIcon> = {
  profile: CircleUser,
  login: LockKeyhole,
  tokens: KeyRound,
  "mcp-calls": ScrollText,
  appearance: Palette,
  language: Languages,
  variables: Braces,
  overview: Layers,
  "member-spaces": UsersRound,
  members: Users,
  roles: ShieldCheck,
  groups: Users,
  resources: Network,
  "row-policy": ShieldCheck,
  connections: Database,
  credentials: KeyRound,
  "folders-domains": FolderTree,
  recycle: Trash2,
  performance: Gauge,
  general: Settings2,
  users: UserCog,
  providers: LockKeyhole,
  outbound: ShieldCheck,
  ai: Sparkles,
  clients: Plug,
  capabilities: Puzzle,
  storage: HardDrive,
  timezone: Globe,
  branding: Shapes,
  analytics: ChartLine,
  license: BadgeCheck,
  "system-variables": Braces,
  cube: SearchCode,
  "semantic-server": Server,
  drivers: Cable,
  "error-logs": Bug,
  "system-logs": ScrollText,
  "alert-channels": BellRing,
};


export const DEFAULT_TENANT = "default";







export const TENANT_PLATFORM_SECTIONS: readonly string[] = [
  "ai",
  "credentials",
  "system-variables",
  "recycle",

  "mcp-calls",
];


export function settingsScopesFor(role: string | undefined): SettingsScope[] {
  return role === "admin" ? ["account", "spaces", "platform"] : ["account", "spaces"];
}

export function settingsNavigationFor(
  scope: SettingsScope,
  role: string | undefined,
  tenantId: string = DEFAULT_TENANT,


  options: { performance?: boolean; spaceManage?: boolean } = {},
): SettingsNavItem[] {
  if (!settingsScopesFor(role).includes(scope)) return [];

  return (
    SETTINGS_SECTIONS[scope]
      .filter((section) => section !== "appearance" && section !== "language")
      .filter((section) => section !== "performance" || options.performance === true)

      .filter(
        (section) => scope !== "spaces" || section !== "mcp-calls" || options.spaceManage === true,
      )

      .filter((section) => section !== "member-spaces" || role === "admin")
      .filter(
        (section) =>
          scope !== "platform" ||
          tenantId === DEFAULT_TENANT ||
          TENANT_PLATFORM_SECTIONS.includes(section),
      )
      .map((section) => ({
        section,
        labelKey: `common:settings.section.${section}`,
        icon: icons[section] ?? Settings2,
        group: groups[scope][section] ?? "account",
      }))
  );
}
