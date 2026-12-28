"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { dropKept, keepOnlyKept, useKeptTabKey } from "@/components/keep-alive";
import { useSpace } from "@/components/space-provider";
import { spaceListKey, useSpaceIdentity } from "@/lib/space-hooks";
import { spaceQueryKey } from "@/lib/space-selection";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { performSpaceSwitch, planLinkSwitch, planScopeSwitch } from "@/lib/space-switch";
import { confirmDialog } from "@/lib/confirm";
import { dropTabState, keepOnlyTabs, readTabState } from "@/lib/tab-state";
import { isSettingsPath, settingsHref, workspacePathFor } from "@/lib/settings-route";
import {
  HOME_PATH,
  canonicalTabPath,
  tabIdentity,
  type PageTabIcon,
  closeOtherTabs,
  closeTab,
  closeTabsToTheLeft,
  closeTabsToTheRight,
  forgetTabs,
  labelFor,
  loadTabs,
  loadWorkspacePath,
  openTab,
  reorderTabs,
  saveTabs,
  saveWorkspacePath,
  tabScope,
  type PageTab,
} from "@/lib/page-tabs";

type PageTabsContextType = {
  tabs: PageTab[];
  activePath: string;

  workspacePath: string;
  returnToWorkspace: () => void;
  close: (path: string) => void;
  closeAll: () => void;
  closeOthers: (path: string) => void;
  closeToTheLeft: (path: string) => void;
  closeToTheRight: (path: string) => void;
  reorder: (fromPath: string, toPath: string) => void;




  refresh: (path: string) => void;

  refreshToken: number;





  setActiveTitle: (label: string, icon?: PageTabIcon) => void;




  setTabTitle: (path: string, label: string, icon?: PageTabIcon) => void;





  switchSpace: (spaceId: string, linkPath?: string) => void;

  deleteSpace: (spaceId: string, deleteRequest: () => Promise<void>) => Promise<boolean>;
};



const FALLBACK: PageTabsContextType = {
  tabs: [],
  activePath: "",
  workspacePath: HOME_PATH,
  returnToWorkspace: () => {},
  close: () => {},
  closeAll: () => {},
  closeOthers: () => {},
  closeToTheLeft: () => {},
  closeToTheRight: () => {},
  reorder: () => {},
  refresh: () => {},
  refreshToken: 0,
  setActiveTitle: () => {},
  setTabTitle: () => {},
  switchSpace: () => {},
  deleteSpace: async () => false,
};

const PageTabsContext = createContext<PageTabsContextType>(FALLBACK);






function unlessUnsaved(
  paths: string[],
  run: () => void,
  description = translate("common:unsavedDescription"),
) {
  if (!paths.some((path) => readTabState(tabIdentity(path), "page.unsaved"))) return run();
  void confirmDialog({
    title: translate("common:unsavedTitle"),
    description,
    confirmLabel: translate("common:unsavedLeave"),
    cancelLabel: translate("common:unsavedStay"),
    destructive: true,
  }).then((ok) => {
    if (ok) run();
  });
}


let contentScope: string | null = null;

function PageTabsProviderInner({ children }: { children: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const client = useQueryClient();
  const { current, spaces } = useSpace();
  const { me, tenant, actor } = useSpaceIdentity();
  const search = searchParams.toString();
  const fullPath = canonicalTabPath(search ? `${pathname}?${search}` : pathname);
  const homeLabel = labelFor(HOME_PATH, "");

  const [tabs, setTabs] = useState<PageTab[]>(() => [{ path: HOME_PATH, label: homeLabel }]);
  const [workspacePath, setWorkspacePath] = useState(HOME_PATH);



  const scope = tabScope(tenant, actor, current?.id);
  const scopeRef = useRef(scope);
  const persist = useCallback((next: PageTab[]) => saveTabs(next, scopeRef.current), []);
  const [stored] = useState(() => {
    if (typeof window === "undefined") return null;
    if (contentScope !== null && contentScope !== scope) {

      keepOnlyTabs([]);
      keepOnlyKept([]);
    }
    contentScope = scope;
    return loadTabs(homeLabel, scope);
  });


  useEffect(() => {
    setTabs((previous) => {
      const next = previous
        .filter((tab) => tab.path !== HOME_PATH)
        .reduce(openTab, stored ?? loadTabs(homeLabel, scope));
      persist(next);
      return next;
    });
    setWorkspacePath((previous) => loadWorkspacePath(scope) ?? previous);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);




  useEffect(() => {
    if (isSettingsPath(pathname)) return;
    const tab: PageTab = {
      path: fullPath,
      label: labelFor(pathname, search),
      titleKind: "default",
    };
    setTabs((previous) => {
      const existing = previous.find((t) => tabIdentity(t.path) === tabIdentity(tab.path));
      const next = openTab(previous, existing ? { ...existing, path: fullPath } : tab);
      if (next !== previous) persist(next);
      return next;
    });
  }, [fullPath, pathname, search, persist]);

  useEffect(() => {
    if (isSettingsPath(pathname)) return;
    setWorkspacePath((previous) => workspacePathFor(fullPath, previous));
    saveWorkspacePath(fullPath, scopeRef.current);
  }, [fullPath, pathname]);
  const returnToWorkspace = useCallback(
    () => router.push(workspacePath, { scroll: false }),
    [router, workspacePath],
  );


  const switching = useRef(false);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (switching.current) return;
      if (!tabs.some((tab) => readTabState(tabIdentity(tab.path), "page.unsaved"))) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [tabs]);

  const close = useCallback(
    (path: string) => {





      unlessUnsaved([path], () => {
        const next = closeTab(tabs, path);

        dropTabState(tabIdentity(path));
        dropKept(tabIdentity(path));
        persist(next);
        setTabs(next);
        if (path === fullPath) {

          const closedIndex = tabs.findIndex((t) => t.path === path);
          const fallback = next[closedIndex] ?? next[closedIndex - 1] ?? next[0];
          router.push(fallback.path);
        }
      });
    },
    [tabs, fullPath, router, persist],
  );



  const bulkClose = useCallback(
    (compute: (tabs: PageTab[]) => PageTab[], anchorPath: string) => {
      const next = compute(tabs);
      if (next === tabs) return;
      const closing = tabs.filter((tab) => !next.some((kept) => kept.path === tab.path));
      unlessUnsaved(
        closing.map((tab) => tab.path),
        () => {
          keepOnlyTabs(next.map((t) => tabIdentity(t.path)));
          keepOnlyKept(next.map((t) => tabIdentity(t.path)));
          persist(next);
          setTabs(next);
          if (!next.some((t) => t.path === fullPath)) router.push(anchorPath);
        },
      );
    },
    [tabs, fullPath, router, persist],
  );

  const closeOthers = useCallback(
    (path: string) => bulkClose((t) => closeOtherTabs(t, path), path),
    [bulkClose],
  );
  const closeAll = useCallback(() => {
    if (tabs.length > 1) bulkClose((t) => closeOtherTabs(t, HOME_PATH), HOME_PATH);
  }, [bulkClose, tabs.length]);
  const closeToTheLeft = useCallback(
    (path: string) => bulkClose((t) => closeTabsToTheLeft(t, path), path),
    [bulkClose],
  );
  const closeToTheRight = useCallback(
    (path: string) => bulkClose((t) => closeTabsToTheRight(t, path), path),
    [bulkClose],
  );

  const reorder = useCallback(
    (fromPath: string, toPath: string) => {
      const next = reorderTabs(tabs, fromPath, toPath);
      if (next === tabs) return;
      persist(next);
      setTabs(next);
    },
    [tabs, persist],
  );

  const [refreshToken, setRefreshToken] = useState(0);
  const refresh = useCallback(
    (path: string) => {
      unlessUnsaved([path], () => {



        dropTabState(tabIdentity(path));
        dropKept(tabIdentity(path));
        if (path === fullPath) setRefreshToken((n) => n + 1);
        void client.invalidateQueries({ refetchType: "active" });
      });
    },
    [client, fullPath],
  );




  useEffect(() => {
    if (scopeRef.current === scope) return;
    const owner = tabScope(tenant, actor);
    const newOwner = !scopeRef.current.startsWith(owner);
    scopeRef.current = scope;
    contentScope = scope;
    const here = tabIdentity(fullPath);
    const editing = readTabState(here, "page.unsaved") === true;
    keepOnlyTabs(editing ? [here] : []);
    keepOnlyKept(editing ? [here] : []);
    if (newOwner) {

      client.removeQueries({ type: "inactive" });
      if (!editing)
        void client.resetQueries({
          predicate: ({ queryKey: [name] }) => name !== "whoami" && name !== "spaces",
        });
    }
    const next = openTab(loadTabs(homeLabel, scope), {
      path: fullPath,
      label: labelFor(pathname, search),
      titleKind: "default",
    });
    persist(next);
    setTabs(next);
    if (isSettingsPath(pathname)) setWorkspacePath(loadWorkspacePath(scope) ?? HOME_PATH);
    else saveWorkspacePath(fullPath, scope);
    if (!editing) setRefreshToken((n) => n + 1);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  const switchSpace = useCallback(
    (spaceId: string, linkPath?: string) => {
      if (spaceId === current?.id) return;
      unlessUnsaved(
        tabs.map((tab) => tab.path),
        () => {
          switching.current = true;

          if (pathname === HOME_PATH && search) saveWorkspacePath(`/?${search}`, scopeRef.current);
          const target = tabScope(tenant, actor, spaceId);
          const plan = planScopeSwitch(target, tabs, fullPath, homeLabel);
          performSpaceSwitch(spaceId, target, linkPath ? planLinkSwitch(plan, linkPath) : plan);
        },
        translate("host:m_fdc3bf0db6c9"),
      );
    },
    [current?.id, tabs, fullPath, homeLabel, pathname, search, tenant, actor],
  );

  const deleteSpace = useCallback(
    async (spaceId: string, deleteRequest: () => Promise<void>) => {
      const deletingCurrent = current?.id === spaceId;
      const fallback = spaces.find(
        (space) => space.kind === "personal" && space.owner_id === me.data?.actor_id,
      );
      if (deletingCurrent && !fallback)
        throw new Error(translate("common:settings.deleteSpaceFallbackUnavailable"));

      if (
        deletingCurrent &&
        tabs.some((tab) => readTabState(tabIdentity(tab.path), "page.unsaved")) &&
        !(await confirmDialog({
          title: translate("common:unsavedTitle"),
          description: translate("common:settings.deleteSpaceCurrentHelp"),
          confirmLabel: translate("common:unsavedLeave"),
          cancelLabel: translate("common:unsavedStay"),
          destructive: true,
        }))
      )
        return false;

      const overview = settingsHref({ scope: "spaces", section: "overview", targetSpace: null });
      await deleteRequest();

      if (deletingCurrent && fallback) {
        switching.current = true;
        const target = tabScope(tenant, actor, fallback.id);
        const plan = planScopeSwitch(target, tabs, workspacePath, homeLabel);
        saveWorkspacePath(plan.target, target);

        forgetTabs(tabScope(tenant, actor, spaceId));
        performSpaceSwitch(fallback.id, target, { ...plan, target: overview });
      } else {
        forgetTabs(tabScope(tenant, actor, spaceId));

        client.removeQueries({ queryKey: spaceQueryKey(tenant, actor, spaceId) });

        const lists = [spaceListKey(tenant, actor), spaceListKey(tenant, actor, true)];
        for (const key of lists)
          client.setQueryData<SpaceSummary[]>(key, (previous) =>
            previous?.filter((space) => space.id !== spaceId),
          );
        router.replace(overview);
        for (const key of lists) void client.invalidateQueries({ queryKey: key, exact: true });
      }
      return true;
    },
    [
      current?.id,
      spaces,
      me.data?.actor_id,
      tabs,
      workspacePath,
      homeLabel,
      client,
      tenant,
      actor,
      router,
    ],
  );

  const setActiveTitle = useCallback(
    (label: string, icon?: PageTabIcon) => {
      setTabs((previous) => {
        const next = openTab(previous, { path: fullPath, label, icon, titleKind: "custom" });
        if (next !== previous) persist(next);
        return next;
      });
    },
    [fullPath, persist],
  );

  const setTabTitle = useCallback(
    (path: string, label: string, icon?: PageTabIcon) => {
      setTabs((previous) => {
        const next = openTab(previous, { path, label, icon, titleKind: "custom" });
        if (next !== previous) persist(next);
        return next;
      });
    },
    [persist],
  );

  const value = useMemo(
    () => ({
      tabs,
      activePath: fullPath,
      workspacePath,
      returnToWorkspace,
      close,
      closeAll,
      closeOthers,
      closeToTheLeft,
      closeToTheRight,
      reorder,
      refresh,
      refreshToken,
      setActiveTitle,
      setTabTitle,
      switchSpace,
      deleteSpace,
    }),
    [
      tabs,
      fullPath,
      workspacePath,
      returnToWorkspace,
      close,
      closeAll,
      closeOthers,
      closeToTheLeft,
      closeToTheRight,
      reorder,
      refresh,
      refreshToken,
      setActiveTitle,
      setTabTitle,
      switchSpace,
      deleteSpace,
    ],
  );

  return <PageTabsContext.Provider value={value}>{children}</PageTabsContext.Provider>;
}








export function PageTabsProvider({ children }: { children: React.ReactNode }) {
  const { locale: uiLocale } = useLocale();

  return (
    <Suspense fallback={<>{children}</>}>
      <PageTabsProviderInner>{children}</PageTabsProviderInner>
    </Suspense>
  );
}

export function usePageTabs() {
  const { locale: uiLocale } = useLocale();

  return useContext(PageTabsContext);
}


export function usePageTabTitle(title: string | undefined, icon?: PageTabIcon) {
  const { locale: uiLocale } = useLocale();

  const { setActiveTitle, setTabTitle } = usePageTabs();

  const keptKey = useKeptTabKey();
  useEffect(() => {
    if (!title) return;
    if (keptKey) setTabTitle(keptKey, title, icon);
    else setActiveTitle(title, icon);
  }, [title, icon, keptKey, setActiveTitle, setTabTitle]);
}
