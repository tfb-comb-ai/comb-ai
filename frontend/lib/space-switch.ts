import {
  HOME_PATH,
  canonicalTabPath,
  labelFor,
  openTab,
  saveTabs,
  type PageTab,
} from "@/lib/page-tabs";
import { SPACE_STORAGE_KEY } from "@/lib/space-selection";















export function spaceNeutralPath(path: string): string {
  const canonical = canonicalTabPath(path);
  const [pathname, query = ""] = canonical.split("?");
  const params = new URLSearchParams(query);
  switch (pathname) {
    case "/reports":
    case "/reports/view":

      return canonical;
    case "/reports/library":
      return "/reports/library";
    case "/data-factory": {

      const kind = params.get("kind");
      return kind ? `/data-factory?kind=${encodeURIComponent(kind)}` : "/data-factory";
    }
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
      return canonical;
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





export function planLinkSwitch(
  tabs: PageTab[],
  activePath: string,
  homeLabel: string,
  linkPath: string,
): SpaceSwitchPlan {
  const plan = planSpaceSwitch(tabs, activePath, homeLabel);
  const [pathname, search = ""] = linkPath.split("?");
  return {
    tabs: openTab(plan.tabs, { path: linkPath, label: labelFor(pathname, search) }),
    target: linkPath,
  };
}


export function performSpaceSwitch(spaceId: string, plan: SpaceSwitchPlan): void {
  saveTabs(plan.tabs);
  try {
    localStorage.setItem(SPACE_STORAGE_KEY, spaceId);
  } catch {

  }
  window.location.assign(plan.target);
}
