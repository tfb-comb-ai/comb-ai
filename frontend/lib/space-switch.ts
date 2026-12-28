import {
  HOME_PATH,
  canonicalTabPath,
  labelFor,
  loadTabs,
  loadWorkspacePath,
  openTab,
  saveTabs,
  tabIdentity,
  type PageTab,
} from "@/lib/page-tabs";
import { isSettingsPath } from "@/lib/settings-route";
import { chooseSpace } from "@/lib/space-selection";















export function spaceNeutralPath(path: string): string {
  const canonical = canonicalTabPath(path);
  const [pathname, query = ""] = canonical.split("?");
  const params = new URLSearchParams(query);
  if (isSettingsPath(pathname)) return canonical;
  switch (pathname) {
    case "/docs":
    case "/ai/share":
    case "/reports":
    case "/reports/view":

      return canonical;
    case "/reports/library":
      return "/reports/library";
    case "/data-factory": {

      const kind = params.get("kind");
      return kind ? `/data-factory?kind=${encodeURIComponent(kind)}` : "/data-factory";
    }
    case "/metrics/view":
      return "/metrics";
    case "/workflows/edit":
      return "/workflows";
    case "/admin/collections/edit":
      return "/data-factory?kind=collection";
    case "/admin/datasets/edit":
      return "/data-factory?kind=table";
    case "/models/edit":
      return "/data-factory?kind=model";
    case "/explore":
      return "/explore";
    default:
      return pathname;
  }
}

export type SpaceSwitchPlan = { tabs: PageTab[]; target: string };


export function planSpaceSwitch(
  tabs: PageTab[],
  activePath: string,
  homeLabel: string,
): SpaceSwitchPlan {
  const next = tabs
    .filter((tab) => tab.path !== HOME_PATH)
    .reduce<PageTab[]>(
      (acc, tab) => {
        const neutral = spaceNeutralPath(tab.path);
        if (neutral === canonicalTabPath(tab.path)) return openTab(acc, tab);
        const [pathname, search = ""] = neutral.split("?");
        return openTab(acc, { path: neutral, label: labelFor(pathname, search) });
      },
      [{ path: HOME_PATH, label: homeLabel }],
    );
  return { tabs: next, target: spaceNeutralPath(activePath) };
}





export function planScopeSwitch(
  scope: string,
  tabs: PageTab[],
  activePath: string,
  homeLabel: string,
): SpaceSwitchPlan {
  const last = loadWorkspacePath(scope);
  const active = tabIdentity(activePath);
  if (last === null)
    return planSpaceSwitch(
      tabs.filter((tab) => tabIdentity(tab.path) === active),
      activePath,
      homeLabel,
    );
  return {
    tabs: loadTabs(homeLabel, scope),
    target: isSettingsPath(activePath.split("?")[0]) ? activePath : last,
  };
}





export function planLinkSwitch(plan: SpaceSwitchPlan, linkPath: string): SpaceSwitchPlan {
  const [pathname, search = ""] = linkPath.split("?");
  return {
    tabs: openTab(plan.tabs, { path: linkPath, label: labelFor(pathname, search) }),
    target: linkPath,
  };
}


export function performSpaceSwitch(spaceId: string, scope: string, plan: SpaceSwitchPlan): void {
  saveTabs(plan.tabs, scope);
  chooseSpace(spaceId);
  window.location.assign(plan.target);
}
