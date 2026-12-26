
export type SettingsScope = "account" | "spaces" | "platform";
export type SettingsRoute = {
  scope: SettingsScope;
  section: string;
  targetSpace: string | null;
};

export const SETTINGS_SECTIONS: Record<SettingsScope, readonly string[]> = {
  account: ["profile", "login", "tokens", "mcp-calls", "appearance", "language", "variables"],
  spaces: [
    "overview",

    "member-spaces",
    "members",
    "roles",
    "groups",
    "resources",
    "row-policy",
    "connections",
    "variables",
    "credentials",
    "folders-domains",
    "recycle",
    "performance",
    "mcp-calls",
    "general",
  ],
  platform: [
    "users",
    "providers",
    "outbound",
    "ai",
    "connections",
    "credentials",
    "clients",
    "capabilities",
    "storage",
    "timezone",
    "branding",
    "analytics",
    "license",
    "system-variables",
    "cube",
    "semantic-server",
    "drivers",
    "error-logs",
    "system-logs",
    "mcp-calls",
    "alert-channels",
    "recycle",
  ],
};

export const LEGACY_ROUTES: Record<string, Pick<SettingsRoute, "scope" | "section">> = {
  "/settings/profile": { scope: "account", section: "profile" },
  "/settings/variables": { scope: "account", section: "variables" },
  "/settings/spaces": { scope: "spaces", section: "overview" },
  "/settings/users": { scope: "platform", section: "users" },
  "/settings/outbound": { scope: "platform", section: "outbound" },
  "/settings/ai-provider": { scope: "platform", section: "ai" },
  "/settings/cube-inspector": { scope: "platform", section: "cube" },

  "/settings/system-status": { scope: "platform", section: "semantic-server" },
  "/settings/timezone": { scope: "platform", section: "timezone" },
  "/settings/branding": { scope: "platform", section: "branding" },
  "/settings/license": { scope: "platform", section: "license" },
  "/admin/providers": { scope: "platform", section: "providers" },
  "/admin/storage": { scope: "platform", section: "storage" },
  "/admin/capabilities": { scope: "platform", section: "capabilities" },
  "/admin/clients": { scope: "platform", section: "clients" },
  "/admin/connections": { scope: "spaces", section: "connections" },
  "/admin/credentials": { scope: "spaces", section: "credentials" },
  "/recycle": { scope: "spaces", section: "recycle" },
};

export function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname in LEGACY_ROUTES;
}

export function resolveSettingsRoute(
  pathname: string,
  search: URLSearchParams | string = "",
): SettingsRoute | null {
  if (!isSettingsPath(pathname)) return null;
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const legacy = LEGACY_ROUTES[pathname];
  const requested = params.get("scope");
  const scopedResource = pathname === "/admin/connections" || pathname === "/admin/credentials";
  const variableRoute = pathname === "/settings/variables";
  const canChooseScope =
    pathname === "/settings" || variableRoute || (scopedResource && requested !== "account");
  const scope: SettingsScope =
    canChooseScope &&
    (requested === "account" || requested === "spaces" || requested === "platform")
      ? requested
      : (legacy?.scope ?? "account");
  const proposed =
    pathname === "/settings" || pathname === "/settings/spaces"
      ? (params.get("section") ?? (legacy?.scope === scope ? legacy.section : null))
      : variableRoute
        ? scope === "platform"
          ? "system-variables"
          : "variables"
        : legacy?.section;
  const section =
    proposed && SETTINGS_SECTIONS[scope].includes(proposed)
      ? proposed
      : SETTINGS_SECTIONS[scope][0];
  return {
    scope,
    section,
    targetSpace: scope === "spaces" ? params.get("targetSpace") || null : null,
  };
}

export function settingsHref(route: Partial<SettingsRoute> = {}, extras?: URLSearchParams): string {
  const params = new URLSearchParams(extras);

  params.delete("space");
  const scope = route.scope ?? "account";
  params.set("scope", scope);
  params.set("section", route.section ?? SETTINGS_SECTIONS[scope][0]);
  if (scope === "spaces" && route.targetSpace) params.set("targetSpace", route.targetSpace);
  else params.delete("targetSpace");
  return `/settings?${params}`;
}







export function legacySettingsRedirect(pathname: string, search = ""): string | null {
  if (pathname === "/settings") return null;
  const route = resolveSettingsRoute(pathname, search);
  return route && settingsHref(route, new URLSearchParams(search));
}

export function workspacePathFor(path: string, previous = "/"): string {
  return isSettingsPath(path.split("?")[0]) ? previous : path;
}
