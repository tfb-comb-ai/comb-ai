import { translate } from "@/i18n/runtime";
import { t as draftText } from "@/lib/draft-text";
import { pt as portalText } from "@/lib/portal-text";
import { mt as metricText } from "@/lib/metric-text";
import { isSettingsPath } from "@/lib/settings-route";
import {
  canDiscoverBuilders,
  canDiscoverWorkflows,
  canQueryRaw,
  canSeeDataBuilding,
  canSeeTaskCenter,
  canUpload,
} from "./builder-access";
import type { LucideIcon } from "lucide-react";
import type { ResourceSummary } from "./contracts.gen";
import {
  Activity,
  BookOpen,
  Cable,
  Download,
  Braces,
  CalendarClock,
  ChartNoAxesColumn,
  CircleUser,
  Clock,
  Combine,
  Database,
  Factory,
  GitBranch,
  HardDrive,
  History,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  LayoutGrid,
  Gauge,
  Library,
  Network,
  PackageCheck,
  Plug,
  Puzzle,
  Search,
  SearchCode,
  Settings2,
  BadgeCheck,
  Shapes,
  ShieldCheck,
  Sparkles,
  Table2,
  Terminal,
  Trash2,
  Upload,
  UserCog,
  Users,
  WandSparkles,
  Workflow,
  BellRing,
  Compass,
  FolderOpen,
  MessageSquarePlus,
  Send,
} from "lucide-react";













export type NavStatus = "ready" | "planned";

export interface NavLeaf {

  key: string;
  label: string;





  icon: LucideIcon;

  href?: string;
  status: NavStatus;

  admin?: boolean;

  note?: string;
}

export interface NavSection {

  key: string;
  label: string;
  icon: LucideIcon;
  items: NavLeaf[];
}

const ORIGINAL_NAV: NavSection[] = [
  {
    key: "original-0",
    get label() {
      return translate("host:m_2af437d328db");
    },
    icon: ChartNoAxesColumn,
    items: [
      {
        key: "home",
        icon: LayoutDashboard,
        get label() {
          return translate("host:m_f9e02d3c13aa");
        },
        href: "/workbench",
        status: "ready",
      },
      {

        key: "studio",
        icon: WandSparkles,
        get label() {
          return translate("host:m_6b6c8e6c3e2f");
        },

        href: "/",
        status: "ready",
      },
      {
        key: "recycle",
        icon: Trash2,
        get label() {
          return translate("host:m_ba35dc23b245");
        },
        href: "/recycle",
        status: "ready",
      },
      {

        key: "downloads",
        icon: Download,
        get label() {
          return translate("common:downloads.title");
        },
        href: "/downloads",
        status: "ready",
      },
      {
        key: "explore",
        icon: Search,
        get label() {
          return translate("host:m_590a4e600ccb");
        },
        href: "/explore",
        status: "ready",
      },
      {

        key: "reports",
        icon: LayoutGrid,
        get label() {
          return portalText.title();
        },
        href: "/reports",
        status: "ready",
      },
      {
        key: "report-library",
        icon: FolderOpen,
        get label() {
          return translate("host:m_c405b02ae3b6");
        },
        href: "/reports/library",
        status: "ready",
      },
      {

        key: "metrics",
        icon: Gauge,
        get label() {
          return metricText.title();
        },
        href: "/metrics",
        status: "ready",
      },
      {
        key: "docs",
        icon: BookOpen,
        get label() {
          return translate("common:docsTitle");
        },
        href: "/docs",
        status: "ready",
      },
      {
        key: "ai",
        icon: Sparkles,
        get label() {
          return translate("host:m_174ac0c1c5bc");
        },
        href: "/ai",
        status: "ready",
      },
      {

        key: "connect-ai",
        icon: Cable,
        get label() {
          return translate("host:m_feff78e9f545");
        },
        href: "/connect",
        status: "ready",
      },
    ],
  },
  {
    key: "original-1",
    get label() {
      return translate("host:m_becb5df9dbcb");
    },
    icon: Shapes,
    items: [


      {
        key: "sql",
        icon: Terminal,
        get label() {
          return translate("host:m_6369c8800ff1");
        },
        href: "/sql",
        status: "ready",
        admin: true,
      },
      {
        key: "models",
        icon: Network,
        get label() {
          return translate("host:m_abf46d9cdb01");
        },
        href: "/models",
        status: "ready",
        admin: true,
      },

      {
        key: "model-access",
        icon: Plug,
        get label() {
          return translate("host:m_bc9b653fb094");
        },
        href: "/models/access",
        status: "ready",
      },
      {
        key: "catalog",
        icon: Library,
        get label() {
          return translate("host:m_86658b5d7aae");
        },
        status: "planned",
        get note() {
          return translate("host:m_e77d39b5b8a6");
        },
      },
    ],
  },
  {
    key: "original-2",


    get label() {
      return translate("host:m_c71d0bca46eb");
    },
    icon: Workflow,
    items: [
      {
        key: "workflows",
        icon: Workflow,
        get label() {
          return translate("host:m_871e861429b2");
        },
        href: "/workflows",
        status: "ready",
        admin: true,
      },
      {
        key: "workflow-runs",
        icon: History,
        get label() {
          return translate("host:m_6e55e0f207bf");
        },
        href: "/workflows/runs",
        status: "ready",
        admin: true,
      },
      {
        key: "workflow-templates",
        icon: LayoutTemplate,
        get label() {
          return translate("host:m_afd8a25f3078");
        },
        status: "planned",
        admin: true,
        get note() {
          return translate("host:m_331909dd38db");
        },
      },
    ],
  },
  {
    key: "original-3",
    get label() {
      return translate("host:m_62fef475da96");
    },
    icon: Database,
    items: [
      {
        key: "connections",
        icon: Database,
        get label() {
          return translate("host:m_186be2232e2c");
        },
        href: "/admin/connections",
        status: "ready",
        admin: true,
      },
      {
        key: "datasets",
        icon: Table2,


        get label() {
          return translate("host:m_73700494331f");
        },
        href: "/admin/datasets",
        status: "ready",
        admin: true,
      },
      {



        key: "collections",
        icon: Combine,
        get label() {
          return translate("host:m_bc51fb4e2e35");
        },
        href: "/admin/collections",
        status: "ready",
        admin: true,
      },
      {

        key: "upload",
        icon: Upload,
        get label() {
          return translate("host:m_e5026085f8f9");
        },
        href: "/admin/upload",
        status: "ready",
        admin: true,
      },
      {
        key: "runs",
        icon: PackageCheck,
        get label() {
          return translate("host:m_5704fb209d13");
        },
        href: "/admin/runs",
        status: "ready",
        admin: true,
      },
      {
        key: "schedules",
        icon: CalendarClock,
        get label() {
          return translate("host:m_3c39e9bde120");
        },

        href: "/tasks",
        status: "ready",
        admin: true,
      },
      {
        key: "lineage",
        icon: GitBranch,
        get label() {
          return translate("host:m_2645fa2b7892");
        },
        status: "planned",
        admin: true,
        get note() {
          return translate("host:m_9d42c96f4fce");
        },
      },
    ],
  },
  {
    key: "original-4",
    get label() {
      return translate("host:m_910887705c7a");
    },
    icon: Settings2,
    items: [
      {
        key: "providers",
        icon: ShieldCheck,
        get label() {
          return translate("host:m_80527b7d0f96");
        },
        href: "/admin/providers",
        status: "ready",
        admin: true,
      },
      {


        key: "storage",
        icon: HardDrive,
        get label() {
          return translate("host:m_fb587283ec59");
        },
        href: "/admin/storage",
        status: "ready",
        admin: true,
      },
      {



        key: "jobs",
        icon: Activity,
        get label() {
          return translate("host:m_a053c08d6de4");
        },
        href: "/admin/jobs",
        status: "ready",
        admin: true,
      },
      {
        key: "capabilities",
        icon: Puzzle,
        get label() {
          return translate("host:m_565099cd3178");
        },
        href: "/admin/capabilities",
        status: "ready",
        admin: true,
      },
      {
        key: "credentials",
        icon: KeyRound,
        get label() {
          return translate("host:m_058f672b8779");
        },
        href: "/admin/credentials",
        status: "ready",
        admin: true,
      },
      {
        key: "clients",
        icon: Plug,
        get label() {
          return translate("host:m_5582c873ebfb");
        },
        href: "/admin/clients",
        status: "ready",
        admin: true,
      },
      {

        key: "users",
        icon: UserCog,
        get label() {
          return translate("host:m_0d0e1a86b3aa");
        },
        href: "/settings/users",
        status: "ready",
        admin: true,
      },
      {
        key: "spaces",
        icon: Users,
        get label() {
          return translate("host:m_7837ac1808f5");
        },
        href: "/settings/spaces",
        status: "ready",
      },
      {

        key: "profile",
        icon: CircleUser,
        get label() {
          return translate("host:m_aff95a53b063");
        },
        href: "/settings/profile",
        status: "ready",
      },
      {
        key: "variables",
        icon: Braces,
        get label() {
          return translate("host:m_a772fa4ebe36");
        },
        href: "/settings/variables",
        status: "ready",
      },
      {
        key: "outbound",
        icon: ShieldCheck,
        get label() {
          return translate("host:m_1c831a869458");
        },
        href: "/settings/outbound",
        status: "ready",
        admin: true,
      },
      {


        key: "cube-inspector",
        icon: SearchCode,
        get label() {
          return translate("host:m_277cd37cb8a4");
        },
        href: "/settings/cube-inspector",
        status: "ready",
        admin: true,
      },
      {
        key: "ai-provider",
        icon: Sparkles,
        get label() {
          return translate("host:m_5767e205d56b");
        },
        href: "/settings/ai-provider",
        status: "ready",
        admin: true,
      },
      {

        key: "semantic-server",
        icon: Activity,
        get label() {
          return translate("common:semanticServer.title");
        },
        href: "/settings/system-status",
        status: "ready",
        admin: true,
      },
      {
        key: "timezone",
        icon: Clock,
        get label() {
          return translate("host:m_9c2391b3d37a");
        },
        href: "/settings/timezone",
        status: "ready",
        admin: true,
      },
      {
        key: "branding",
        icon: Shapes,
        get label() {
          return translate("host:m_4e06e07425b5");
        },
        href: "/settings/branding",
        status: "ready",
        admin: true,
      },
      {
        key: "license",
        icon: BadgeCheck,
        get label() {
          return translate("common:settings.section.license");
        },
        href: "/settings/license",
        status: "ready",
        admin: true,
      },
    ],
  },
];

const factoryItem: NavLeaf = {
  key: "data-factory",
  get label() {
    return translate("host:m_9b08ce0032da");
  },
  icon: Factory,
  href: "/data-factory",
  status: "ready",
  admin: true,
};
const byKey = new Map(
  ORIGINAL_NAV.flatMap((section) => section.items).map((item) => [item.key, item]),
);
byKey.set(factoryItem.key, factoryItem);
byKey.set("code", {
  key: "code",
  icon: GitBranch,
  get label() {

    return draftText.navAdvanced();
  },
  href: "/code",
  status: "ready",
});
byKey.set("settings", {
  key: "settings",
  icon: Settings2,
  get label() {
    return translate("common:settings.title");
  },
  href: "/settings",
  status: "ready",
});



const studioAction = (
  go: string,
  icon: LucideIcon,
  labelKey: string,
  soonKey?: string,
): NavLeaf => ({
  key: `studio-${go}`,
  icon,
  get label() {
    return translate(labelKey);
  },
  ...(soonKey
    ? {
        status: "planned" as const,
        get note() {
          return translate(soonKey);
        },
      }
    : { href: `/?go=${go}`, status: "ready" as const }),
});
for (const item of [
  studioAction("new", MessageSquarePlus, "host:m_ea4b29f58f87"),
  studioAction("assets", FolderOpen, "host:m_c5da57d69c77"),
  studioAction("templates", LayoutTemplate, "host:m_afd8a25f3078"),
  studioAction("skills", Puzzle, "host:m_af6a50e9eea8"),
  studioAction("explore", Compass, "host:m_cfe6ecc12b84"),
  studioAction("schedule", Send, "host:m_60947f0c240c", "host:m_ee215a10c92a"),
  studioAction("alerts", BellRing, "host:m_6406d409c964", "host:m_4e862537fcc6"),
])
  byKey.set(item.key, item);
const group = (key: string, labelKey: string, icon: LucideIcon, keys: string[]): NavSection => ({
  key,
  get label() {
    return translate(labelKey);
  },
  icon,
  items: keys.map((key) => byKey.get(key)!),
});
export const NAV: NavSection[] = [


  group("portal", "host:m_81921395adbe", LayoutGrid, ["reports"]),

  group("studio", "host:m_6b6c8e6c3e2f", WandSparkles, [
    "studio",
    "studio-new",
    "studio-assets",
    "studio-templates",
    "studio-skills",
    "studio-explore",
    "studio-schedule",
    "studio-alerts",
  ]),
  group("analysis", "host:m_ed997ef917b5", ChartNoAxesColumn, [
    "home",
    "explore",
    "report-library",
    "metrics",
    "sql",
    "ai",
    "connect-ai",
    "docs",
    "downloads",
  ]),
  group("data", "host:m_6d98c9450bf6", Database, [
    "data-factory",
    "code",
    "model-access",
    "upload",
    "workflows",
    "catalog",
    "workflow-templates",
  ]),
  group("operations", "host:m_9c93d718e765", Workflow, [
    "workflow-runs",
    "runs",
    "jobs",
    "schedules",
    "lineage",
  ]),
  group("settings", "common:settings.title", Settings2, ["settings"]),
];








export function isActive(href: string | undefined, pathname: string): boolean {
  if (!href) return false;
  if (href === "/settings") return isSettingsPath(pathname);
  if (
    href === "/data-factory" &&
    ["/admin/datasets", "/admin/collections", "/admin/upload", "/models"].some(
      (p) => pathname === p || pathname.startsWith(p + "/"),
    )
  )
    return true;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}







export function activeHref(pathname: string): string | null {
  let best: string | null = null;
  for (const section of NAV) {
    for (const item of section.items) {
      if (isActive(item.href, pathname) && item.href!.length > (best?.length ?? -1)) {
        best = item.href!;
      }
    }
  }
  return best;
}






export function navFor(
  role: string | undefined,
  capabilities: readonly string[] = [],
  resources: readonly ResourceSummary[] = [],
  spaceId?: string,
): NavSection[] {
  const isAdmin = role === "admin";
  const builder = canSeeDataBuilding(role, capabilities, resources, spaceId);
  return NAV.map((section) => ({
    ...section,
    items: section.items

      .filter(() => section.key !== "data" || builder)
      .filter(
        (item) =>
          !item.admin ||
          isAdmin ||
          (item.key === "data-factory" && canDiscoverBuilders(capabilities, resources, spaceId)) ||
          (item.key === "workflows" && canDiscoverWorkflows(capabilities, resources, spaceId)) ||
          (item.key === "schedules" && canSeeTaskCenter(capabilities, resources, spaceId)) ||
          (item.key === "sql" && canQueryRaw(capabilities)) ||
          (item.key === "upload" && canUpload(role, capabilities)),
      ),
  })).filter((section) => section.items.length > 0);
}


export function findNav(pathname: string): { section: NavSection; item: NavLeaf } | null {
  const href = activeHref(pathname);
  if (!href) return null;
  for (const section of NAV) {
    for (const item of section.items) {
      if (item.href === href) return { section, item };
    }
  }
  return null;
}








export function isFullBleed(pathname: string): boolean {
  return (
    FULL_BLEED_PAGES.includes(pathname) ||
    FULL_BLEED_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  );
}



export const FULL_BLEED_PAGES = ["/", "/workflows"];



export const FULL_BLEED_PATHS = [
  "/code",
  "/admin/collections/edit",
  "/models/edit",
  "/recycle",
  "/data-factory",
  "/workflows/edit",
  "/reports",
  "/explore",
  "/graphic-walker",
  "/perspective",
];
