"use client";




import "@mantine/core/styles.css";
import "@mantine/dates/styles.css";
import "./shell.css";
import { Portal, type MantineThemeOverride } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QueryObserver, useQueryClient } from "@tanstack/react-query-v4";
import { PinWhileHidden } from "@/components/kept-activity";
import { pinActiveQueries } from "@/lib/pin-queries";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { onReportExportChanged } from "../export-gate";
import { useWhoAmI } from "@/lib/hooks";
import { useAppearance } from "@/components/appearance/provider";
import ErrorBoundary from "../../frontend/features/errorBoundary/ErrorBoundary";
import ChartColorMappingContextProvider from "../../frontend/hooks/useChartColorConfig/ChartColorMappingContextProvider";
import { useProject } from "../../frontend/hooks/useProject";
import { ProjectRouteContext } from "../../frontend/hooks/useProjectRoute";
import ChartHistory from "../../frontend/pages/ChartHistory";
import DashboardHistory from "../../frontend/pages/DashboardHistory";
import DashboardPage from "../../frontend/pages/Dashboard";
import MinimalDashboard from "../../frontend/pages/MinimalDashboard";
import ExplorerPage from "./ExplorerPage";
import SavedExplorer from "../../frontend/pages/SavedExplorer";
import AbilityProvider from "../../frontend/providers/Ability/AbilityProvider";
import ActiveJobProvider from "../../frontend/providers/ActiveJob/ActiveJobProvider";
import { Ability } from "@casl/ability";
import AppProvider from "../../frontend/providers/App/AppProvider";
import AppProviderContext from "../../frontend/providers/App/context";
import useApp from "../../frontend/providers/App/useApp";
import { useAbilityContext } from "../../frontend/providers/Ability/useAbilityContext";
import FullscreenProvider from "../../frontend/providers/Fullscreen/FullscreenProvider";
import MantineProvider from "../../frontend/providers/MantineProvider";
import { PortalTargetContext } from "../../frontend/providers/PortalTarget/PortalTargetContext";
import ReactQueryProvider from "../../frontend/providers/ReactQuery/ReactQueryProvider";
import SchedulerJobsContext from "../../frontend/providers/SchedulerJobs/context";
import TrackingProvider from "../../frontend/providers/Tracking/TrackingProvider";
import { hostBackend } from "../api/backend";
import { captureWhenReady, registerScreenshotHost, useScreenshotJob } from "../export/screenshot";
import { acquireHandlers, updateHandlerContext } from "../api/handlers";
import { onKeptDropped, useKeptBusy, useKeptTabKey } from "@/components/keep-alive";
import { RouteBridge } from "./RouteBridge";
import { hostHref, toHostUrl } from "./routing";
import { useCurrentChange } from "./useCurrentChange";
import { onModelsChanged } from "../models-changed";
import { useLocale } from "@/i18n/provider";
import type { PreviewSource } from "../preview";
import { ReportReadOnlyContext, readOnlyRules, useReportReadOnly } from "../read-only";
import { onSchemeChange } from "./scheme-change";



function ProjectScope() {
  const { t } = useLocale();
  const { projectUuid } = useParams();
  const { data: project, error } = useProject(projectUuid);


  const app = useApp();
  const { user } = app;
  const ability = useAbilityContext();
  const [abilityReady, setAbilityReady] = useState(() => ability.rules.length > 0);


  const readOnly = useReportReadOnly();
  const scoped = useMemo(() => {
    if (!readOnly || !user.data) return app;
    const rules = readOnlyRules(user.data.abilityRules);
    return { ...app, user: { ...user, data: { ...user.data, ability: new Ability(rules) } } };
  }, [app, user, readOnly]);
  useEffect(() => {
    if (!user.data) return;
    ability.update(readOnly ? readOnlyRules(user.data.abilityRules) : user.data.abilityRules);
    setAbilityReady(true);
  }, [ability, user.data, readOnly]);
  const value = useMemo(
    () =>
      project && projectUuid
        ? { project, projectUuid, projectUrlIdentifier: project.slug ?? project.projectUuid }
        : null,
    [project, projectUuid],
  );
  if (error)
    return <p className="p-4">{error.error?.message ?? t("lightdash:load_space_error")}</p>;
  if (!value || !abilityReady)
    return (
      <p className="p-4" role="status">
        {t("lightdash:loading_space")}
      </p>
    );
  return (
    <AppProviderContext.Provider value={scoped}>
      <ProjectRouteContext.Provider value={value}>
        <Outlet />
      </ProjectRouteContext.Provider>
    </AppProviderContext.Provider>
  );
}



function Unrouted() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (toHostUrl(pathname)) return;
    console.warn("报表层未接入的 Lightdash 路径，已忽略：", pathname);
    navigate(-1);
  }, [pathname, navigate]);
  return null;
}



const NO_JOBS = { jobs: [], registerJobs: () => {}, hasActiveJobs: false };


function RouterScope({ reportId }: { reportId?: string }) {
  return (
    <TrackingProvider enabled={false}>
      <AbilityProvider>
        <ChartColorMappingContextProvider>
          <ActiveJobProvider>
            <SchedulerJobsContext.Provider value={NO_JOBS}>
              <RouteBridge reportId={reportId} />
              <Outlet />
            </SchedulerJobsContext.Provider>
          </ActiveJobProvider>
        </ChartColorMappingContextProvider>
      </AbilityProvider>
    </TrackingProvider>
  );
}



const createRouter = (initialPath: string, reportId?: string) =>
  createMemoryRouter(
    [
      {
        element: <RouterScope reportId={reportId} />,
        children: [
          {
            path: "/projects/:projectUuid",
            element: <ProjectScope />,
            children: [
              { path: "tables/:tableId?", element: <ExplorerPage /> },

              { path: "saved/:savedQueryUuid/history", element: <ChartHistory /> },
              { path: "saved/:savedQueryUuid/:mode?", element: <SavedExplorer /> },

              { path: "dashboards/:dashboardUuid/history", element: <DashboardHistory /> },
              { path: "dashboards/:dashboardUuid/:mode?", element: <DashboardPage /> },
              {
                path: "dashboards/:dashboardUuid/:mode/tabs/:tabUuid?",
                element: <DashboardPage />,
              },
              { index: true, element: <Unrouted /> },
              { path: "*", element: <Unrouted /> },
            ],
          },
          { path: "*", element: <Unrouted /> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );





function ModelRefresh() {
  const client = useQueryClient();
  useEffect(() => onModelsChanged(() => void client.invalidateQueries(["tables"])), [client]);
  return null;
}


function PaletteRefresh() {
  const client = useQueryClient();
  useEffect(
    () =>
      onSchemeChange(() => {
        void client.invalidateQueries(["organization"]);
        void client.invalidateQueries(["project"]);
        void client.invalidateQueries(["saved_query"]);
      }),
    [client],
  );
  return null;
}


function ExportGateRefresh() {
  const client = useQueryClient();
  useEffect(() => onReportExportChanged(() => void client.invalidateQueries(["user"])), [client]);
  return null;
}


function KeepWhileHidden() {
  const client = useQueryClient();
  useKeptBusy(() => client.isFetching() + client.isMutating() > 0);
  const pin = useCallback(
    () =>
      pinActiveQueries(client, (options) => new QueryObserver(client, options).subscribe(() => {})),
    [client],
  );

  const held = useRef<(() => void) | null>(null);
  return <PinWhileHidden pin={pin} held={held} />;
}

function ScreenshotHost() {
  const id = useId();
  useEffect(() => registerScreenshotHost(id), [id]);
  const job = useScreenshotJob(id);
  return job ? <ScreenshotFrame job={job} /> : null;
}

function ScreenshotFrame({ job }: { job: NonNullable<ReturnType<typeof useScreenshotJob>> }) {
  const [router] = useState(() =>
    createMemoryRouter(
      [
        {
          element: <RouterScope />,
          children: [
            {
              path: "/minimal/projects/:projectUuid",
              element: <ProjectScope />,
              children: [{ path: "dashboards/:dashboardUuid", element: <MinimalDashboard /> }],
            },
          ],
        },
      ],
      { initialEntries: [job.path] },
    ),
  );
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (frame.current) void captureWhenReady(frame.current, job);
  }, [job]);
  return (
    <div
      ref={frame}
      aria-hidden
      inert

      data-comb-export=""
      style={{
        position: "fixed",
        top: 0,
        left: -100_000,
        width: job.width,
        background: "var(--mantine-color-body)",
        pointerEvents: "none",
      }}
    >
      <RouterProvider router={router} />
    </div>
  );
}

export function LightdashShell({
  space,
  initialPath,
  reportId,
  preview,
  onPath,
  readOnly = false,
}: {
  space: SpaceSummary;
  initialPath: string;
  reportId?: string;

  readOnly?: boolean;

  preview?: PreviewSource;

  onPath?: (path: string) => void;
}) {
  const { t } = useLocale();
  const me = useWhoAmI();
  const { theme: designTheme } = useAppearance();
  const { resolvedTheme } = useTheme();
  const scheme = resolvedTheme === "dark" ? "dark" : "light";
  const spaceRef = useRef(space);
  spaceRef.current = space;
  const reportRef = useRef(reportId);
  reportRef.current = reportId;
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const userId = me.data?.actor_id;
  const userName = me.data?.display_name || undefined;
  const change = useCurrentChange();
  const [ready, setReady] = useState(false);
  const [router] = useState(() => createRouter(initialPath, reportId));
  useEffect(
    () => onPath && router.subscribe(({ location }) => onPath(location.pathname + location.search)),
    [router, onPath],
  );




  const keptKey = useKeptTabKey();
  const held = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!userId) return;
    if (!held.current) {
      held.current = acquireHandlers(hostBackend, {
        space: spaceRef.current,
        userId,
        userName,
        reportId: reportRef.current,
        change,
        preview: previewRef.current,
      });
      if (keptKey)
        onKeptDropped(keptKey, () => {
          held.current?.();
          held.current = null;
        });
    }
    setReady(true);
    if (keptKey) return;
    return () => {
      held.current?.();
      held.current = null;
      setReady(false);
    };
  }, [userId, keptKey]);

  useEffect(() => {
    if (userId) updateHandlerContext({ space, userId, userName, reportId, change, preview });
  }, [space, userId, userName, reportId, change, preview]);

  const root = useRef<HTMLDivElement>(null);
  const getRootElement = useCallback(() => root.current ?? undefined, []);
  const portalId = `lightdash-portal-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;




  useEffect(() => {
    const rewrite = (event: Event) => {
      const link = (event.target as Element | null)?.closest?.("a[href^='/projects/']");
      if (!link || !link.closest(".lightdash-root")) return;
      const url = hostHref(link.getAttribute("href") ?? "");
      if (url) link.setAttribute("href", url);
    };
    document.addEventListener("pointerover", rewrite, true);
    document.addEventListener("focusin", rewrite, true);
    return () => {
      document.removeEventListener("pointerover", rewrite, true);
      document.removeEventListener("focusin", rewrite, true);
    };
  }, []);
  const themeOverride = useMemo<MantineThemeOverride>(
    () => ({

      ...(designTheme === "minimal"
        ? {
            fontFamily: "inherit",
            fontFamilyMonospace: "var(--font-mono)",
            headings: { fontFamily: "inherit" },
            defaultRadius: "var(--radius)",
            radius: {
              xs: "calc(var(--radius) * 0.6)",
              sm: "calc(var(--radius) * 0.8)",
              md: "var(--radius)",
              lg: "calc(var(--radius) * 1.4)",
              xl: "calc(var(--radius) * 1.8)",
            },
            fontSizes: {
              xs: "0.6875rem",
              sm: "0.75rem",
              md: "0.8125rem",
              lg: "0.875rem",
              xl: "1rem",
            },
          }
        : {}),
      components: { Portal: Portal.extend({ defaultProps: { target: `#${portalId}` } }) },
    }),
    [designTheme, portalId],
  );

  if (!ready)
    return (
      <p className="p-4" role="status">
        {t("lightdash:loading_reports")}
      </p>
    );
  return (
    <>
      {createPortal(
        <div
          id={portalId}
          className="lightdash-root"
          data-design-theme={designTheme}
          data-mantine-color-scheme={scheme}
        />,
        document.body,
      )}
      <ReactQueryProvider>
        <MantineProvider
          themeOverride={themeOverride}
          notificationsLimit={3}
          forceColorScheme={scheme}
          cssVariablesSelector=".lightdash-root"
          getRootElement={getRootElement}
          syncBodyColorMode={false}
        >
          <div
            ref={root}


            className="lightdash-root isolate flex min-h-0 flex-1 flex-col"
            data-design-theme={designTheme}
          >
            <PortalTargetContext.Provider value={`#${portalId}`}>
              <ModalsProvider>
                <AppProvider>
                  <FullscreenProvider enabled={false}>
                    <ErrorBoundary wrapper={{ mt: "4xl" }}>
                      <ReportReadOnlyContext.Provider value={readOnly}>
                        <RouterProvider router={router} />
                      </ReportReadOnlyContext.Provider>
                      <ScreenshotHost />
                      <ModelRefresh />
                      <ExportGateRefresh />
                      <PaletteRefresh />
                    </ErrorBoundary>
                  </FullscreenProvider>
                </AppProvider>
              </ModalsProvider>
            </PortalTargetContext.Provider>
          </div>
        </MantineProvider>
        <KeepWhileHidden />
      </ReactQueryProvider>
    </>
  );
}
