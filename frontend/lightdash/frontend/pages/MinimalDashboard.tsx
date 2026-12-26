// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import type {
    Dashboard,
    DashboardFilters,
    DashboardFilterRule,
    DashboardTab,
    ParametersValuesMap,
} from '@lightdash/common';
import {
    assertUnreachable,
    DASHBOARD_GRID_CLASS,
    DashboardTileTypes,
    EXPORT_TAB_PAGE_CLASS,
    getPagedExportOrphanHomeTabUuid,
    isDashboardScheduler,
    isTileInSelectedTabs,
    SessionStorageKeys,
} from '@lightdash/common';
import { Stack, Text, Title } from '@mantine/core';
import { useSessionStorage } from '@mantine/hooks';
import { IconLayoutDashboard } from '@tabler/icons-react';
import {
    Fragment,
    useCallback,
    useEffect,
    useMemo,
    useState,
    type FC,
} from 'react';
import { type Layout } from 'react-grid-layout';
import { useParams } from 'react-router';
import { validate as isUuidString } from 'uuid';
import ScreenshotProgressIndicator from '../components/common/ScreenshotProgressIndicator';
import ScreenshotReadyIndicator from '../components/common/ScreenshotReadyIndicator';
import SuboptimalState from '../components/common/SuboptimalState/SuboptimalState';
import ChartTile from '../components/DashboardTiles/DashboardChartTile';
import DataAppTile from '../components/DashboardTiles/DashboardDataAppTile';
import HeadingTile from '../components/DashboardTiles/DashboardHeadingTile';
import LoomTile from '../components/DashboardTiles/DashboardLoomTile';
import MarkdownTile from '../components/DashboardTiles/DashboardMarkdownTile';
import SqlChartTile from '../components/DashboardTiles/DashboardSqlChartTile';
import MinimalDashboardTabs from '../components/MinimalDashboardTabs';
import {
    getReactGridLayoutConfig,
    getResponsiveGridLayoutProps,
} from '../features/dashboardTabs/gridUtils';
import { ResponsiveGridLayout } from '../features/dashboardTabs/ResponsiveGridLayout';
import { useScheduler } from '../features/scheduler/hooks/useScheduler';
import { useDashboardQuery } from '../hooks/dashboard/useDashboard';
import { useDateZoomGranularitySearch } from '../hooks/useExplorerRoute';
import { useProject } from '../hooks/useProject';
import {
    ProjectRouteContext,
    useOptionalProjectRoute,
} from '../hooks/useProjectRoute';
import { useProjects } from '../hooks/useProjects';
import { useProjectUuid } from '../hooks/useProjectUuid';
import useSearchParams from '../hooks/useSearchParams';
import DashboardProvider from '../providers/Dashboard/DashboardProvider';
import useDashboardContext from '../providers/Dashboard/useDashboardContext';
import useDashboardTileStatusContext from '../providers/Dashboard/useDashboardTileStatusContext';
import '../styles/export-paged-tabs.css';
import '../styles/react-grid.css';
import { getProjectUrlIdentifier } from '../utils/projectUrl';

type TabWithUrls = DashboardTab & {
    prevUrl: string | null;
    nextUrl: string | null;
    selfUrl: string;
};

type TabGroup = {
    key: string;
    tab: DashboardTab | null;
    tiles: Dashboard['tiles'];
    layouts: { lg: Layout[]; md: Layout[] };
};

type MinimalDashboardContentProps = {
    filteredAndSortedDashboardTiles: Dashboard['tiles'];
    layouts: { lg: Layout[]; md: Layout[] };
    tabGroups: TabGroup[] | null;
    gridProps: ReturnType<typeof getResponsiveGridLayoutProps>;
    isTabEmpty: boolean;
    canNavigateBetweenTabs: boolean;
    tabsWithUrls: TabWithUrls[];
    activeTab: DashboardTab | null;
    exportPagedTabs: boolean;
};

const renderDashboardTile = (tile: Dashboard['tiles'][number]) => {
    switch (tile.type) {
        case DashboardTileTypes.SAVED_CHART:
            return (
                <ChartTile
                    key={tile.uuid}
                    minimal
                    tile={tile}
                    isEditMode={false}
                    onDelete={() => {}}
                    onEdit={() => {}}
                />
            );
        case DashboardTileTypes.MARKDOWN:
            return (
                <MarkdownTile
                    key={tile.uuid}
                    tile={tile}
                    isEditMode={false}
                    onDelete={() => {}}
                    onEdit={() => {}}
                />
            );
        case DashboardTileTypes.LOOM:
            return (
                <LoomTile
                    key={tile.uuid}
                    tile={tile}
                    isEditMode={false}
                    onDelete={() => {}}
                    onEdit={() => {}}
                />
            );
        case DashboardTileTypes.SQL_CHART:
            return (
                <SqlChartTile
                    key={tile.uuid}
                    tile={tile}
                    isEditMode={false}
                    onDelete={() => {}}
                    onEdit={() => {}}
                />
            );
        case DashboardTileTypes.HEADING:
            return (
                <HeadingTile
                    key={tile.uuid}
                    tile={tile}
                    isEditMode={false}
                    onDelete={() => {}}
                    onEdit={() => {}}
                />
            );
        case DashboardTileTypes.DATA_APP:
            return (
                <DataAppTile
                    key={tile.uuid}
                    tile={tile}
                    isEditMode={false}
                    onDelete={() => {}}
                    onEdit={() => {}}
                />
            );
        default:
            return assertUnreachable(
                tile,
                `Dashboard tile type is not recognised`,
            );
    }
};

const MinimalDashboardContent: FC<MinimalDashboardContentProps> = ({
    filteredAndSortedDashboardTiles,
    layouts,
    tabGroups,
    gridProps,
    isTabEmpty,
    canNavigateBetweenTabs,
    tabsWithUrls,
    activeTab,
    exportPagedTabs,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const dashboard = useDashboardContext((c) => c.dashboard);
    const isDashboardLoading = useDashboardContext((c) => c.isDashboardLoading);
    const dashboardTiles = useDashboardContext((c) => c.dashboardTiles);
    const setDashboardTiles = useDashboardContext((c) => c.setDashboardTiles);
    const setDashboardTabs = useDashboardContext((c) => c.setDashboardTabs);

    const isReadyForScreenshot = useDashboardTileStatusContext(
        (c) => c.isReadyForScreenshot,
    );
    const expectedScreenshotTilesCount = useDashboardTileStatusContext(
        (c) => c.expectedScreenshotTilesCount,
    );
    const screenshotReadyTilesCount = useDashboardTileStatusContext(
        (c) => c.screenshotReadyTilesCount,
    );
    const screenshotErroredTilesCount = useDashboardTileStatusContext(
        (c) => c.screenshotErroredTilesCount,
    );
    const expectedScreenshotTileUuids = useDashboardTileStatusContext(
        (c) => c.expectedScreenshotTileUuids,
    );
    const screenshotReadyTileUuids = useDashboardTileStatusContext(
        (c) => c.screenshotReadyTileUuids,
    );
    const screenshotErroredTileUuids = useDashboardTileStatusContext(
        (c) => c.screenshotErroredTileUuids,
    );

    useEffect(() => {
        if (isDashboardLoading) return;
        if (dashboardTiles) return;

        setDashboardTiles(dashboard?.tiles ?? []);
        setDashboardTabs(dashboard?.tabs ?? []);
    }, [
        isDashboardLoading,
        dashboard,
        dashboardTiles,
        setDashboardTiles,
        setDashboardTabs,
    ]);




    if (!dashboardTiles) {
        return null;
    }

    return (
        <>

            {canNavigateBetweenTabs && (
                <MinimalDashboardTabs
                    tabs={tabsWithUrls}
                    activeTabId={activeTab?.uuid || null}
                />
            )}




            <div className={DASHBOARD_GRID_CLASS}>
                {isTabEmpty ? (
                    <SuboptimalState
                        icon={IconLayoutDashboard}
                        title={shuziBiTranslate("lightdash:ui_tab_is_empty_2f52d38f")}
                        mt="40px"
                    />
                ) : tabGroups ? (




                    tabGroups.map((group) => {
                        const grid =
                            group.tiles.length === 0 ? (
                                <SuboptimalState
                                    icon={IconLayoutDashboard}
                                    title={shuziBiTranslate("lightdash:ui_tab_is_empty_2f52d38f")}
                                    mt="40px"
                                />
                            ) : (
                                <ResponsiveGridLayout
                                    {...gridProps}
                                    layouts={group.layouts}
                                >
                                    {group.tiles.map((tile) => (
                                        <div key={tile.uuid}>
                                            {renderDashboardTile(tile)}
                                        </div>
                                    ))}
                                </ResponsiveGridLayout>
                            );
                        if (!exportPagedTabs) {
                            return <Fragment key={group.key}>{grid}</Fragment>;
                        }


                        return (
                            <div
                                key={group.key}
                                className={EXPORT_TAB_PAGE_CLASS}
                            >
                                {dashboard && (
                                    <Stack gap={0} p="md">
                                        <Title order={3}>
                                            {dashboard.name}
                                        </Title>
                                        {group.tab && (
                                            <Text size="sm" c="dimmed">
                                                {group.tab.name}
                                            </Text>
                                        )}
                                    </Stack>
                                )}
                                {grid}
                            </div>
                        );
                    })
                ) : (
                    <ResponsiveGridLayout {...gridProps} layouts={layouts}>
                        {filteredAndSortedDashboardTiles.map((tile) => (
                            <div key={tile.uuid}>
                                {renderDashboardTile(tile)}
                            </div>
                        ))}
                    </ResponsiveGridLayout>
                )}
            </div>

            <ScreenshotProgressIndicator
                expectedTileUuids={expectedScreenshotTileUuids}
                readyTileUuids={screenshotReadyTileUuids}
                erroredTileUuids={screenshotErroredTileUuids}
            />
            {isReadyForScreenshot && (
                <ScreenshotReadyIndicator
                    tilesTotal={expectedScreenshotTilesCount}
                    tilesReady={screenshotReadyTilesCount}
                    tilesErrored={screenshotErroredTilesCount}
                />
            )}
        </>
    );
};

const MinimalDashboard: FC = () => {
    const { dashboardUuid, tabUuid } = useParams();
    const projectUuid = useProjectUuid();
    const projectUrlIdentifier =
        useOptionalProjectRoute()?.projectUrlIdentifier ?? projectUuid;

    const schedulerUuid = useSearchParams('schedulerUuid');

    const [sendNowSchedulerFilters] = useSessionStorage<
        DashboardFilterRule[] | undefined
    >({
        key: SessionStorageKeys.SEND_NOW_SCHEDULER_FILTERS,
    });

    const [sendNowSchedulerDashboardFilters] = useSessionStorage<
        DashboardFilters | undefined
    >({
        key: SessionStorageKeys.SEND_NOW_SCHEDULER_DASHBOARD_FILTERS,
    });

    const [sendNowSchedulerParameters] = useSessionStorage<
        ParametersValuesMap | undefined
    >({
        key: SessionStorageKeys.SEND_NOW_SCHEDULER_PARAMETERS,
    });

    const schedulerTabs = useSearchParams('selectedTabs');
    const dateZoom = useDateZoomGranularitySearch();

    const {
        data: dashboard,
        isError: isDashboardError,
        error: dashboardError,
    } = useDashboardQuery({
        uuidOrSlug: dashboardUuid,
        projectUuid,
    });

    const [activeTab, setActiveTab] = useState<DashboardTab | null>(null);

    useEffect(() => {


        const visibleTabs = dashboard?.tabs.filter((tab) => !tab.hidden) ?? [];
        const matchedTab =
            visibleTabs.find((tab) => tab.uuid === tabUuid) ?? visibleTabs[0];
        setActiveTab(matchedTab || null);
    }, [tabUuid, dashboard?.tabs]);

    const {
        data: scheduler,
        isError: isSchedulerError,
        error: schedulerError,
    } = useScheduler(schedulerUuid, {
        enabled: !!schedulerUuid && !sendNowSchedulerFilters,
    });

    const schedulerDashboardFilters = useMemo(() => {
        return sendNowSchedulerDashboardFilters;
    }, [sendNowSchedulerDashboardFilters]);

    const schedulerFilters = useMemo(() => {
        if (schedulerUuid && scheduler && isDashboardScheduler(scheduler)) {
            return scheduler.filters;
        }

        return sendNowSchedulerFilters;
    }, [scheduler, schedulerUuid, sendNowSchedulerFilters]);

    const schedulerParameters = useMemo(() => {
        if (schedulerUuid && scheduler && isDashboardScheduler(scheduler)) {
            return scheduler.parameters;
        }

        return sendNowSchedulerParameters;
    }, [scheduler, schedulerUuid, sendNowSchedulerParameters]);

    const schedulerTabsSelected = useMemo<(string | null)[] | undefined>(() => {
        if (schedulerTabs) {
            return JSON.parse(schedulerTabs);
        }
        return undefined;
    }, [schedulerTabs]);



    const exportPagedTabs = useSearchParams('exportPagedTabs') === 'true';



    useEffect(() => {
        if (exportPagedTabs && dashboard?.name) {
            document.title = dashboard.name;
        }
    }, [exportPagedTabs, dashboard?.name]);

    const generateTabUrl = useCallback(
        (tabId: string) =>
            `/minimal/projects/${projectUrlIdentifier}/dashboards/${dashboard?.slug ?? dashboardUuid}/view/tabs/${tabId}`,
        [projectUrlIdentifier, dashboard?.slug, dashboardUuid],
    );

    const sortedTabs = useMemo(
        () => dashboard?.tabs.sort((a, b) => a.order - b.order) ?? [],
        [dashboard?.tabs],
    );

    const tabsWithUrls = useMemo(() => {
        return sortedTabs.map((tab, index) => {
            const prevTab = sortedTabs[index - 1];
            const nextTab = sortedTabs[index + 1];

            return {
                ...tab,
                prevUrl: prevTab ? generateTabUrl(prevTab.uuid) : null,
                nextUrl: nextTab ? generateTabUrl(nextTab.uuid) : null,
                selfUrl: generateTabUrl(tab.uuid),
            };
        });
    }, [sortedTabs, generateTabUrl]);

    const gridProps = getResponsiveGridLayoutProps({
        stackVerticallyOnSmallestBreakpoint: true,
    });

    const filteredAndSortedDashboardTiles = useMemo(() => {
        const filteredTiles =
            dashboard?.tiles.filter((tile) => {




                if (schedulerTabsSelected) {
                    return isTileInSelectedTabs(tile, schedulerTabsSelected);
                }


                if (!activeTab) {
                    return true;
                }


                if (tile.tabUuid === activeTab.uuid) return true;


                const tileHasNoTab = !tile.tabUuid;
                const isFirstTab = activeTab.uuid === sortedTabs[0]?.uuid;

                return tileHasNoTab && isFirstTab;
            }) ?? [];


        return filteredTiles.sort((a, b) => {
            const tabAIndex = sortedTabs.findIndex(
                (tab) => tab.uuid === a.tabUuid,
            );
            const tabBIndex = sortedTabs.findIndex(
                (tab) => tab.uuid === b.tabUuid,
            );
            return tabAIndex - tabBIndex;
        });
    }, [dashboard?.tiles, schedulerTabsSelected, activeTab, sortedTabs]);

    const layouts = useMemo(() => {
        return {
            lg: filteredAndSortedDashboardTiles.map<Layout>((tile) =>
                getReactGridLayoutConfig(tile, false, gridProps.cols.lg),
            ),
            md: filteredAndSortedDashboardTiles.map<Layout>((tile) =>
                getReactGridLayoutConfig(tile, false, gridProps.cols.md),
            ),
        };
    }, [filteredAndSortedDashboardTiles, gridProps.cols]);













    const tabGroups = useMemo<TabGroup[] | null>(() => {
        if (!schedulerTabsSelected) return null;

        const tilesByTab = new Map<string, Dashboard['tiles']>();
        const orphanTiles: Dashboard['tiles'] = [];
        for (const tile of filteredAndSortedDashboardTiles) {
            if (!tile.tabUuid) {
                orphanTiles.push(tile);
                continue;
            }
            const bucket = tilesByTab.get(tile.tabUuid) ?? [];
            bucket.push(tile);
            tilesByTab.set(tile.tabUuid, bucket);
        }

        const buildLayouts = (tiles: Dashboard['tiles']) => ({
            lg: tiles.map((tile) =>
                getReactGridLayoutConfig(tile, false, gridProps.cols.lg),
            ),
            md: tiles.map((tile) =>
                getReactGridLayoutConfig(tile, false, gridProps.cols.md),
            ),
        });

        const selectedTabUuids = (
            schedulerTabsSelected as (string | null)[]
        ).filter((t): t is string => t !== null);
        const groupTabs = sortedTabs.filter((tab) =>
            exportPagedTabs
                ? selectedTabUuids.includes(tab.uuid)
                : (tilesByTab.get(tab.uuid)?.length ?? 0) > 0,
        );





        const orphanHomeTabUuid = getPagedExportOrphanHomeTabUuid(
            groupTabs.map((t) => t.uuid),
        );
        const groups: TabGroup[] = [];
        let orphansAssigned = false;
        for (const tab of groupTabs) {
            const tabTiles = tilesByTab.get(tab.uuid) ?? [];
            const attachOrphansHere =
                orphanTiles.length > 0 &&
                !orphansAssigned &&
                (!exportPagedTabs || tab.uuid === orphanHomeTabUuid);
            const tiles = attachOrphansHere
                ? [...orphanTiles, ...tabTiles]
                : tabTiles;
            if (attachOrphansHere) orphansAssigned = true;
            groups.push({
                key: tab.uuid,
                tab,
                tiles,
                layouts: buildLayouts(tiles),
            });
        }




        if (!orphansAssigned && orphanTiles.length > 0 && !exportPagedTabs) {
            groups.push({
                key: 'orphan-tiles',
                tab: null,
                tiles: orphanTiles,
                layouts: buildLayouts(orphanTiles),
            });
        }
        return groups;
    }, [
        schedulerTabsSelected,
        exportPagedTabs,
        filteredAndSortedDashboardTiles,
        sortedTabs,
        gridProps.cols,
    ]);

    if (isDashboardError || isSchedulerError) {
        if (dashboardError) return <span>{dashboardError.error.message}</span>;
        if (schedulerError) return <span>{schedulerError.error.message}</span>;
    }

    if (!dashboard) {
        return <span><ShuziBiText i18nKey="lightdash:native_filters_autocomplete_loading" /></span>;
    }

    if (schedulerUuid && !scheduler) {
        return <span><ShuziBiText i18nKey="lightdash:native_filters_autocomplete_loading" /></span>;
    }



    if (dashboard.tiles.length === 0 && !exportPagedTabs) {
        return <span><ShuziBiText i18nKey="lightdash:ui_no_tiles_2b254ca3" /></span>;
    }





    const isTabEmpty =
        !exportPagedTabs &&
        !!activeTab &&
        filteredAndSortedDashboardTiles.length === 0;

    const canNavigateBetweenTabs =
        !schedulerTabsSelected && tabsWithUrls.length > 0;

    return (
        <DashboardProvider
            projectUuid={projectUuid}
            schedulerDashboardFilters={schedulerDashboardFilters}
            schedulerFilters={schedulerFilters}
            schedulerParameters={schedulerParameters}
            schedulerTabsSelected={schedulerTabsSelected}
            dateZoom={dateZoom}
            defaultInvalidateCache={true}
        >
            <MinimalDashboardContent
                filteredAndSortedDashboardTiles={
                    filteredAndSortedDashboardTiles
                }
                layouts={layouts}
                tabGroups={tabGroups}
                gridProps={gridProps}
                isTabEmpty={!!isTabEmpty}
                canNavigateBetweenTabs={canNavigateBetweenTabs}
                tabsWithUrls={tabsWithUrls}
                activeTab={activeTab}
                exportPagedTabs={exportPagedTabs}
            />
        </DashboardProvider>
    );
};

const MinimalDashboardRoute: FC = () => {
    const { projectUuid: projectIdentifier } = useParams();
    const isProjectUuid = isUuidString(projectIdentifier ?? '');
    const projectsQuery = useProjects({
        enabled: !!projectIdentifier && !isProjectUuid,
    });
    const projectUuid = isProjectUuid
        ? projectIdentifier
        : projectsQuery.data?.find(
              (project) => project.slug === projectIdentifier,
          )?.projectUuid;
    const projectQuery = useProject(isProjectUuid ? undefined : projectUuid);
    const projectRouteContext = useMemo(
        () =>
            projectUuid && projectQuery.data
                ? {
                      project: projectQuery.data,
                      projectUuid,
                      projectUrlIdentifier: getProjectUrlIdentifier(
                          projectQuery.data,
                      ),
                  }
                : null,
        [projectQuery.data, projectUuid],
    );

    if (
        projectsQuery.isError ||
        (!isProjectUuid && projectQuery.isError) ||
        (!projectUuid && !projectsQuery.isInitialLoading)
    ) {
        return (
            <>
                <Text>
                    {projectsQuery.error?.error.message ??
                        projectQuery.error?.error.message ??
                        `Cannot find project: ${projectIdentifier}`}
                </Text>
                <ScreenshotReadyIndicator
                    tilesTotal={1}
                    tilesReady={0}
                    tilesErrored={1}
                />
            </>
        );
    }

    if (isProjectUuid) {
        return <MinimalDashboard />;
    }

    if (
        projectsQuery.isInitialLoading ||
        projectQuery.isInitialLoading ||
        !projectRouteContext
    ) {
        return null;
    }

    return (
        <ProjectRouteContext.Provider value={projectRouteContext}>
            <MinimalDashboard />
        </ProjectRouteContext.Provider>
    );
};

export default MinimalDashboardRoute;
