// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { DragDropContext, Droppable } from '@hello-pangea/dnd';
import {
    assertUnreachable,
    copyDateZoomTileTargets,
    FeatureFlags,
    type DashboardFilterRule,
    type DashboardTab,
    type DashboardTile,
    type Dashboard as IDashboard,
    type ParametersValuesMap,
    type ParameterValue,
} from '@lightdash/common';
import { Button, Group, Tabs, Tooltip } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { produce } from 'immer';
import cloneDeep from 'lodash/cloneDeep';
import {
    Activity,
    memo,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    useTransition,
    type FC,
} from 'react';
import { type Layout } from 'react-grid-layout';
import { useLocation, useNavigate } from 'react-router';
import { v4 as uuid4 } from 'uuid';
import { DASHBOARD_HEADER_HEIGHT } from '../../components/common/Dashboard/dashboard.constants';
import MantineIcon from '../../components/common/MantineIcon';
import { ScrollToTop } from '../../components/common/ScrollToTop';
import { StickyWithDetection } from '../../components/common/StickyWithDetection';
import EmptyStateNoTiles from '../../components/DashboardTiles/EmptyStateNoTiles';
import { useIsLauncherMounted } from '../../ee/features/aiCopilot/components/Launcher/useIsLauncherMounted';
import { useUiStrings } from '../../ee/providers/Embed/useUiStrings';
import { useActiveTabParameters } from '../../hooks/dashboard/useActiveTabParameters';
import { useHighlightedTile } from '../../hooks/dashboard/useTileLink';
import useToaster from '../../hooks/toaster/useToaster';
import { useProject } from '../../hooks/useProject';
import { useProjectUrlIdentifier } from '../../hooks/useProjectRoute';
import { useServerFeatureFlag } from '../../hooks/useServerOrClientFeatureFlag';
import useApp from '../../providers/App/useApp';
import useDashboardContext from '../../providers/Dashboard/useDashboardContext';
import { TrackSection } from '../../providers/Tracking/TrackingProvider';
import { SectionName } from '../../types/Events';
import '../../styles/droppable.css';
import { DashboardFiltersBar } from '../dashboardFilters/DashboardFiltersBar';
import { DashboardFiltersBarSummary } from '../dashboardFilters/DashboardFiltersBarSummary';
import { doesFilterApplyToTile } from '../dashboardFilters/FilterConfiguration/utils';
import GuidedFilterSetupOverlay from '../dashboardFilters/FilterRequirements/GuidedFilterSetupOverlay';
import { getDateZoomSummaryLabel } from '../dateZoom/utils';
import ErrorBoundary from '../errorBoundary/ErrorBoundary';
import { AddTabModal } from './AddTabModal';
import { TabDeleteModal } from './DeleteTabModal';
import DuplicateTabModal from './DuplicateTabModal';
import { TabEditModal } from './EditTabModal';
import GridTile from './GridTile';
import {
    convertLayoutToBaseCoordinates,
    getDashboardLayouts,
    type DashboardLayouts,
    getResponsiveGridLayoutProps,
    GRID_CONTAINER_PADDING,
} from './gridUtils';
import { ResponsiveGridLayout } from './ResponsiveGridLayout';
import DraggableTab from './Tab';
import styles from './tabs.module.css';
import { useAutoScrollOnDrag } from './useAutoScrollOnDrag';
import { useGridStyles } from './useGridStyles';

const EMPTY_LAYOUTS: DashboardLayouts = {
    lg: [],
    md: [],
    sm: [],
    xs: [],
};

const DASHBOARD_GRID_BOTTOM_PADDING = 60;
const SCROLL_TO_TOP_BOTTOM = 24;
const SCROLL_TO_TOP_BOTTOM_WITH_LAUNCHER = 52;

type TabGridPanelProps = {
    tabUuid: string;
    tiles: DashboardTile[];
    layouts: DashboardLayouts;
    isActive: boolean;
    isEditMode: boolean;
    locked: boolean;
    gridProps: ReturnType<typeof getResponsiveGridLayoutProps>;
    dashboardTabs: DashboardTab[];
    onDragStart: () => void;
    onDragStop: (layout: Layout[]) => void;
    onResizeStart: () => void;
    onResizeStop: (layout: Layout[]) => void;
    onBreakpointChange: (breakpoint: string, cols: number) => void;
    onWidthChange: (width: number) => void;
    onDeleteTile: (tile: IDashboard['tiles'][number]) => Promise<void>;
    onEditTile: (tile: IDashboard['tiles'][number]) => void;
    onAddTiles: (
        tiles: IDashboard['tiles'][number][],

        tileUuidMapping?: Record<string, string>,
    ) => Promise<void>;
};








const TabGridPanel = memo<TabGridPanelProps>(
    ({
        tabUuid,
        tiles,
        layouts,
        isActive,
        isEditMode,
        locked,
        gridProps,
        dashboardTabs,
        onDragStart,
        onDragStop,
        onResizeStart,
        onResizeStop,
        onBreakpointChange,
        onWidthChange,
        onDeleteTile,
        onEditTile,
        onAddTiles,
    }) => {
        return (
            <div
                key={tabUuid}
                data-tab-uuid={tabUuid}
                style={
                    isActive
                        ? { position: 'relative' }
                        : {
                              contentVisibility: 'hidden',
                              containIntrinsicSize: 'auto 1px auto 1px',
                              position: 'absolute' as const,
                              width: '100%',
                              pointerEvents: 'none' as const,
                          }
                }
            >
                <ErrorBoundary>
                    <ResponsiveGridLayout
                        {...gridProps}
                        containerPadding={GRID_CONTAINER_PADDING}
                        onDragStart={onDragStart}
                        onDragStop={onDragStop}
                        onResizeStart={onResizeStart}
                        onResizeStop={onResizeStop}
                        onBreakpointChange={onBreakpointChange}
                        onWidthChange={onWidthChange}
                        layouts={layouts}
                    >
                        {tiles.map((tile, idx) => (
                            <div key={tile.uuid} data-tile-uuid={tile.uuid}>
                                <TrackSection name={SectionName.DASHBOARD_TILE}>
                                    <GridTile
                                        locked={locked}
                                        index={idx}
                                        isEditMode={isEditMode}
                                        tile={tile}
                                        onDelete={onDeleteTile}
                                        onEdit={onEditTile}
                                        tabs={dashboardTabs}
                                        onAddTiles={onAddTiles}
                                    />
                                </TrackSection>
                            </div>
                        ))}
                    </ResponsiveGridLayout>
                </ErrorBoundary>
            </div>
        );
    },
    (prevProps, nextProps) => {

        if (prevProps.isActive !== nextProps.isActive) return false;
        if (prevProps.isEditMode !== nextProps.isEditMode) return false;
        if (prevProps.locked !== nextProps.locked) return false;
        if (prevProps.tiles.length !== nextProps.tiles.length) return false;


        for (let i = 0; i < prevProps.tiles.length; i++) {
            if (prevProps.tiles[i].uuid !== nextProps.tiles[i].uuid)
                return false;
        }



        if (nextProps.isActive && prevProps.layouts !== nextProps.layouts)
            return false;


        return true;
    },
);

type DashboardTabsProps = {
    isEditMode: boolean;
    addingTab: boolean;
    dashboardTiles: DashboardTile[] | undefined;
    activeTab: DashboardTab | undefined;
    handleAddTiles: (tiles: IDashboard['tiles'][number][]) => Promise<void>;
    handleUpdateTiles: (layout: Layout[]) => Promise<void>;
    handleDeleteTile: (tile: IDashboard['tiles'][number]) => Promise<void>;
    handleBatchDeleteTiles: (tile: IDashboard['tiles'][number][]) => void;
    handleEditTile: (tiles: IDashboard['tiles'][number]) => void;
    setAddingTab: (value: React.SetStateAction<boolean>) => void;
    setGridWidth: (value: React.SetStateAction<number>) => void;
    onNewChart?: () => void;


    hasTilesThatSupportFilters: boolean;
    parameterValues: ParametersValuesMap;
    shadowedReservedNames: string[];
    isParameterLoading: boolean;
    missingRequiredParameters: string[];
    pinnedParameters: string[];
    onParameterChange: (key: string, value: ParameterValue | null) => void;
    onParameterClearAll: () => void;
    onParameterPin: (parameterKey: string) => void;
    parameterOrder: string[];
    onParameterReorder: (order: string[]) => void;
};

const DashboardTabs: FC<DashboardTabsProps> = ({
    isEditMode,
    addingTab,
    dashboardTiles,
    activeTab,
    handleAddTiles,
    handleUpdateTiles,
    handleDeleteTile,
    handleBatchDeleteTiles,
    handleEditTile,
    setGridWidth,
    setAddingTab,
    onNewChart,

    hasTilesThatSupportFilters,
    parameterValues,
    shadowedReservedNames,
    isParameterLoading,
    missingRequiredParameters,
    pinnedParameters,
    onParameterChange,
    onParameterClearAll,
    onParameterPin,
    parameterOrder,
    onParameterReorder,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const gridProps = useMemo(
        () => getResponsiveGridLayoutProps({ isEditMode }),
        [isEditMode],
    );
    const [currentCols, setCurrentCols] = useState(gridProps.cols.lg);
    const { showToastError } = useToaster();
    const { health } = useApp();
    const [, startTabTransition] = useTransition();

    const { data: dashboardTabsInMemoryFlag } = useServerFeatureFlag(
        FeatureFlags.DashboardTabsInMemory,
    );
    const keepTabsInMemory = dashboardTabsInMemoryFlag?.enabled ?? false;

    const gridWrapperRef = useRef<HTMLDivElement>(null);
    const [isInteracting, setIsInteracting] = useState(false);

    const gridLineStyles = useGridStyles({ ref: gridWrapperRef });

    const showGridLines = isEditMode && isInteracting;

    const handleUpdateTilesWithScaling = useCallback(
        async (layout: Layout[]) => {
            const unscaledLayout = convertLayoutToBaseCoordinates(
                layout,
                currentCols,
            );
            await handleUpdateTiles(unscaledLayout);
        },
        [currentCols, handleUpdateTiles],
    );

    const { start: startAutoScroll, stop: stopAutoScroll } =
        useAutoScrollOnDrag();

    const handleDragStart = useCallback(() => {
        setIsInteracting(true);
        startAutoScroll();
    }, [startAutoScroll]);
    const handleDragStop = useCallback(
        (layout: Layout[]) => {
            stopAutoScroll();
            setIsInteracting(false);
            void handleUpdateTilesWithScaling(layout);
        },
        [handleUpdateTilesWithScaling, stopAutoScroll],
    );
    const handleResizeStart = useCallback(() => {
        setIsInteracting(true);
        startAutoScroll();
    }, [startAutoScroll]);
    const handleResizeStop = useCallback(
        (layout: Layout[]) => {
            stopAutoScroll();
            setIsInteracting(false);
            void handleUpdateTilesWithScaling(layout);
        },
        [handleUpdateTilesWithScaling, stopAutoScroll],
    );
    const handleBreakpointChange = useCallback(
        (_: string, cols: number) => setCurrentCols(cols),
        [],
    );
    const handleWidthChange = useCallback(
        (cw: number) => setGridWidth(cw),
        [setGridWidth],
    );

    const { search } = useLocation();
    const navigate = useNavigate();
    const dashboard = useDashboardContext((c) => c.dashboard);
    const dashboardUuid = dashboard?.uuid;
    const dashboardIdentifier = dashboard?.slug;
    const projectUuid = useDashboardContext((c) => c.projectUuid);
    const projectUrlIdentifier = useProjectUrlIdentifier();
    const setHaveTabsChanged = useDashboardContext((c) => c.setHaveTabsChanged);
    const dashboardTabs = useDashboardContext((c) => c.dashboardTabs);
    const setDashboardTabs = useDashboardContext((c) => c.setDashboardTabs);
    const setDashboardTiles = useDashboardContext((c) => c.setDashboardTiles);
    const setHaveTilesChanged = useDashboardContext(
        (c) => c.setHaveTilesChanged,
    );
    const dashboardFilters = useDashboardContext((c) => c.dashboardFilters);
    const setDashboardFilters = useDashboardContext(
        (c) => c.setDashboardFilters,
    );
    const setHaveFiltersChanged = useDashboardContext(
        (c) => c.setHaveFiltersChanged,
    );
    const dateZoomConfig = useDashboardContext((c) => c.dateZoomConfig);
    const setDateZoomConfig = useDashboardContext((c) => c.setDateZoomConfig);
    const unmetFilterRequirements = useDashboardContext(
        (c) => c.unmetFilterRequirements,
    );
    const filterableFieldsByTileUuid = useDashboardContext(
        (c) => c.filterableFieldsByTileUuid,
    );
    const isDateZoomDisabled = useDashboardContext((c) => c.isDateZoomDisabled);
    const getUiString = useUiStrings();
    const dateZoomGranularity = useDashboardContext(
        (c) => c.dateZoomGranularity,
    );
    const dashboardTemporaryFilters = useDashboardContext(
        (c) => c.dashboardTemporaryFilters,
    );


    const [isFiltersCollapsed, setIsFiltersCollapsed] =
        useState<boolean>(false);

    const [isHeaderStuck, setIsHeaderStuck] = useState<boolean>(false);

    const isLauncherMounted = useIsLauncherMounted(projectUuid);
    const scrollToTopBottom = isLauncherMounted
        ? SCROLL_TO_TOP_BOTTOM_WITH_LAUNCHER
        : SCROLL_TO_TOP_BOTTOM;
    const dashboardGridBottomPadding =
        DASHBOARD_GRID_BOTTOM_PADDING +
        scrollToTopBottom -
        SCROLL_TO_TOP_BOTTOM;


    const [isEditingTab, setEditingTab] = useState<boolean>(false);
    const [isDeletingTab, setDeletingTab] = useState<boolean>(false);
    const [isDuplicatingTab, setDuplicatingTab] = useState<boolean>(false);
    const [tabToDuplicate, setTabToDuplicate] = useState<DashboardTab | null>(
        null,
    );

    const defaultTab = dashboardTabs?.[0];


    const visibleTabs = useMemo(
        () =>
            isEditMode
                ? dashboardTabs
                : dashboardTabs.filter((tab) => !tab.hidden),
        [dashboardTabs, isEditMode],
    );


    const sortedTabs = visibleTabs.length > 1 ? visibleTabs : [];
    const hasDashboardTiles = dashboardTiles && dashboardTiles.length > 0;
    const tabsEnabled = visibleTabs && visibleTabs.length > 1;






    const visitedTabsRef = useRef(new Set<string>());
    if (activeTab) {
        if (keepTabsInMemory) {
            visitedTabsRef.current.add(activeTab.uuid);
        } else {
            visitedTabsRef.current = new Set([activeTab.uuid]);
        }
    }
    const visitedTabs = visitedTabsRef.current;




    const tilesByTab = useMemo(() => {
        const map = new Map<string, DashboardTile[]>();
        if (!dashboardTiles || !tabsEnabled) return map;

        const tabUuids = new Set(dashboardTabs.map((t) => t.uuid));
        const defaultTabUuid = defaultTab?.uuid;

        for (const tile of dashboardTiles) {
            const effectiveTab =
                tile.tabUuid && tabUuids.has(tile.tabUuid)
                    ? tile.tabUuid
                    : defaultTabUuid;
            if (!effectiveTab) continue;
            const arr = map.get(effectiveTab);
            if (arr) {
                arr.push(tile);
            } else {
                map.set(effectiveTab, [tile]);
            }
        }
        return map;
    }, [dashboardTiles, dashboardTabs, defaultTab?.uuid, tabsEnabled]);

    const layoutsByTab = useMemo(() => {
        const map = new Map<string, DashboardLayouts>();
        for (const [tabUuid, tiles] of tilesByTab) {
            map.set(
                tabUuid,
                getDashboardLayouts(tiles, isEditMode, gridProps.cols),
            );
        }
        return map;
    }, [tilesByTab, isEditMode, gridProps]);




    const visibleTiles = useMemo(() => {
        if (!dashboardTiles) return undefined;
        if (isEditMode) return dashboardTiles;
        const hiddenTabUuids = new Set(
            dashboardTabs.filter((t) => t.hidden).map((t) => t.uuid),
        );
        if (hiddenTabUuids.size === 0) return dashboardTiles;
        return dashboardTiles.filter(
            (t) => !t.tabUuid || !hiddenTabUuids.has(t.tabUuid),
        );
    }, [dashboardTiles, dashboardTabs, isEditMode]);


    const allTilesLayouts = useMemo(
        () =>
            getDashboardLayouts(visibleTiles ?? [], isEditMode, gridProps.cols),
        [visibleTiles, isEditMode, gridProps],
    );




    const hasUnmetFilterRequirementsForCurrentTab = useMemo(() => {
        if (unmetFilterRequirements.length === 0) {
            return false;
        }


        if (!tabsEnabled) {
            return true;
        }

        const doesFilterApplyToCurrentTab = (
            filterRule: DashboardFilterRule,
        ) => {


            if (!filterRule.tileTargets) {
                return true;
            }


            return (
                dashboardTiles?.some((tile) => {
                    if (tile.tabUuid !== activeTab?.uuid) return false;

                    return doesFilterApplyToTile(
                        filterRule,
                        tile,
                        filterableFieldsByTileUuid,
                    );
                }) ?? false
            );
        };

        return unmetFilterRequirements.some((requirement) => {
            switch (requirement.type) {
                case 'single':
                    return doesFilterApplyToCurrentTab(requirement.filter);
                case 'group':

                    return requirement.filters.some(
                        doesFilterApplyToCurrentTab,
                    );
                default:
                    return assertUnreachable(
                        requirement,
                        'Unknown filter requirement type',
                    );
            }
        });
    }, [
        unmetFilterRequirements,
        tabsEnabled,
        dashboardTiles,
        activeTab?.uuid,
        filterableFieldsByTileUuid,
    ]);


    const [isGuidedSetupDismissed, setIsGuidedSetupDismissed] = useState(false);
    const dashboardProjectUuid = useDashboardContext((c) => c.projectUuid);
    const showGuidedSetup = useMemo(
        () =>
            !isEditMode &&
            !isGuidedSetupDismissed &&
            hasUnmetFilterRequirementsForCurrentTab &&
            !!hasDashboardTiles,
        [
            isEditMode,
            isGuidedSetupDismissed,
            hasUnmetFilterRequirementsForCurrentTab,
            hasDashboardTiles,
        ],
    );

    const project = useProject(
        showGuidedSetup ? dashboardProjectUuid : undefined,
    );

    const firstSortedTabUuid = sortedTabs?.[0]?.uuid;
    const isActiveTile = useCallback(
        (tile: DashboardTile) => {
            const tileBelongsToActiveTab = tile.tabUuid === activeTab?.uuid;
            const defaultTabOrFirstTabActived =
                activeTab?.uuid === defaultTab?.uuid ||
                activeTab?.uuid === firstSortedTabUuid;
            const tileHasStaleTabReference =
                !dashboardTabs?.some((tab) => tab.uuid === tile.tabUuid) &&
                defaultTabOrFirstTabActived;
            return (
                !tabsEnabled ||
                tileBelongsToActiveTab ||
                tileHasStaleTabReference
            );
        },
        [
            activeTab?.uuid,
            defaultTab?.uuid,
            firstSortedTabUuid,
            dashboardTabs,
            tabsEnabled,
        ],
    );

    const activeTiles = useMemo(
        () => dashboardTiles?.filter(isActiveTile),
        [dashboardTiles, isActiveTile],
    );
    const activeTabParameters = useActiveTabParameters(activeTiles);


    const totalFiltersCount =
        dashboardFilters.dimensions.length +
        dashboardTemporaryFilters.dimensions.length;
    const totalParametersCount = Object.keys(activeTabParameters).length;

    const currentTabHasTiles = !!dashboardTiles?.some((tile) =>
        isActiveTile(tile),
    );

    const handleChangeTab = useCallback(
        (tab: DashboardTab) => {



            if (keepTabsInMemory) {
                const container = gridWrapperRef.current;
                if (container) {
                    for (const child of container.children) {
                        const panel = child as HTMLElement;
                        if (panel.dataset.tabUuid === tab.uuid) {
                            panel.style.contentVisibility = '';
                            panel.style.containIntrinsicSize = '';
                            panel.style.position = 'relative';
                            panel.style.width = '';
                            panel.style.pointerEvents = '';
                        } else {
                            panel.style.contentVisibility = 'hidden';
                            panel.style.containIntrinsicSize =
                                'auto 1px auto 1px';
                            panel.style.position = 'absolute';
                            panel.style.width = '100%';
                            panel.style.pointerEvents = 'none';
                        }
                    }




                    const tabsRoot = document.querySelector(
                        `.${styles.tabsRoot}`,
                    );
                    if (tabsRoot) {
                        const tabButtons =
                            tabsRoot.querySelectorAll('[role="tab"]');
                        for (const tabEl of tabButtons) {
                            if (tabEl.id?.includes(tab.uuid)) {
                                tabEl.setAttribute('data-active', 'true');
                                tabEl.setAttribute('aria-selected', 'true');
                            } else {
                                tabEl.removeAttribute('data-active');
                                tabEl.setAttribute('aria-selected', 'false');
                            }
                        }
                    }
                }
            }

            const newParams = new URLSearchParams(search);
            startTabTransition(() => {
                void navigate(
                    {
                        pathname: isEditMode
                            ? `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}/edit/tabs/${tab?.uuid}`
                            : `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}/view/tabs/${tab?.uuid}`,
                        search: newParams.toString(),
                    },
                    { replace: true },
                );
            });
        },
        [
            keepTabsInMemory,
            search,
            isEditMode,
            projectUrlIdentifier,
            dashboardIdentifier,
            navigate,
            startTabTransition,
        ],
    );

    const { highlightTileUuid } = useHighlightedTile({
        enabled: !!hasDashboardTiles,
    });



    const hasSwitchedToHighlightedTabRef = useRef(false);
    useEffect(() => {
        if (
            !highlightTileUuid ||
            !tabsEnabled ||
            !activeTab ||
            hasSwitchedToHighlightedTabRef.current
        ) {
            return;
        }
        const tabWithTile = visibleTabs.find((tab) =>
            tilesByTab
                .get(tab.uuid)
                ?.some((tile) => tile.uuid === highlightTileUuid),
        );
        if (!tabWithTile || tabWithTile.uuid === activeTab.uuid) return;

        hasSwitchedToHighlightedTabRef.current = true;
        handleChangeTab(tabWithTile);
    }, [
        highlightTileUuid,
        tabsEnabled,
        activeTab,
        visibleTabs,
        tilesByTab,
        handleChangeTab,
    ]);

    const maxTabsPerDashboard =
        health.data?.dashboard?.maxTabsPerDashboard || 20;
    const currentTabsCount = dashboardTabs?.length || 0;
    const canAddTab = currentTabsCount < maxTabsPerDashboard;

    const handleAddTab = (name: string) => {

        if (currentTabsCount >= maxTabsPerDashboard) {
            showToastError({
                title: shuziBiTranslate("lightdash:ui_tab_limit_reached_39a272b1"),
                subtitle: shuziBiTranslate("lightdash:template_a70b38e9a3b3", {v0: String(maxTabsPerDashboard)}),
            });
            setAddingTab(false);
            return;
        }

        if (name) {
            const newTabs = dashboardTabs ? [...dashboardTabs] : [];
            if (!dashboardTabs?.length) {
                const firstTab = {
                    name: 'Tab 1',
                    uuid: uuid4(),
                    isDefault: true,
                    order: 0,
                    hidden: false,
                };
                newTabs.push(firstTab);

                setDashboardTiles((currentTiles) =>
                    currentTiles?.map((tile) => ({
                        ...tile,
                        tabUuid: firstTab.uuid,
                    })),
                );
                setHaveTilesChanged(true);
            }
            const lastOrd = newTabs.sort((a, b) => b.order - a.order)[0].order;
            const newTab = {
                name: name,
                uuid: uuid4(),
                isDefault: false,
                order: lastOrd + 1,
                hidden: false,
            };
            newTabs.push(newTab);
            setDashboardTabs(newTabs);
            setHaveTabsChanged(true);


            handleChangeTab(newTab);
        }
        setAddingTab(false);
    };

    const handleEditTab = (name: string, changedTabUuid: string) => {
        if (name && changedTabUuid) {
            setDashboardTabs((currentTabs) => {
                const newTabs: DashboardTab[] = currentTabs?.map((tab) => {
                    if (tab.uuid === changedTabUuid) {
                        return { ...tab, name };
                    }
                    return tab;
                });
                return newTabs;
            });
            setHaveTabsChanged(true);
            setEditingTab(false);
        }
    };

    const handleDeleteTab = (tabUuid: string) => {
        setDashboardTabs((currentTabs) => {
            const newTabs: DashboardTab[] = currentTabs?.filter(
                (t) => t.uuid !== tabUuid,
            );
            return newTabs;
        });
        if (activeTab?.uuid === tabUuid) {
            handleChangeTab(
                dashboardTabs.filter((tab) => tab.uuid !== tabUuid)?.[0],
            );
        }
        setHaveTabsChanged(true);
        setDeletingTab(false);

        if (dashboardTabs.length === 1) {

            setDashboardTiles((currentTiles) =>
                currentTiles?.map((tile) => ({
                    ...tile,
                    tabUuid: undefined,
                })),
            );
            setHaveTilesChanged(true);


            void navigate(
                `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}/edit`,
                { replace: true },
            );

            return;
        }

        const tilesToDelete = dashboardTiles?.filter(
            (tile) => tile.tabUuid === tabUuid,
        );
        if (tilesToDelete) {
            handleBatchDeleteTiles(tilesToDelete);
        }
    };

    const handleToggleTabHidden = (tabUuid: string) => {
        setDashboardTabs((currentTabs) =>
            currentTabs?.map((tab) =>
                tab.uuid === tabUuid ? { ...tab, hidden: !tab.hidden } : tab,
            ),
        );
        setHaveTabsChanged(true);
    };

    const handleDuplicateTab = (tabUuid: string) => {
        const tab = dashboardTabs.find((t) => t.uuid === tabUuid);
        if (tab) {
            setTabToDuplicate(tab);
            setDuplicatingTab(true);
        }
    };

    const handleConfirmDuplicateTab = (name: string) => {

        if (currentTabsCount >= maxTabsPerDashboard) {
            showToastError({
                title: shuziBiTranslate("lightdash:ui_tab_limit_reached_39a272b1"),
                subtitle: shuziBiTranslate("lightdash:template_a70b38e9a3b3", {v0: String(maxTabsPerDashboard)}),
            });
            setDuplicatingTab(false);
            setTabToDuplicate(null);
            return;
        }

        if (tabToDuplicate) {
            const lastOrd =
                dashboardTabs.length > 0
                    ? Math.max(...dashboardTabs.map((t) => t.order ?? 0))
                    : -1;
            const newTab = {
                name: name,
                uuid: uuid4(),
                isDefault: false,
                order: lastOrd + 1,
                hidden: false,
            };

            setDashboardTabs((currentTabs) => [...currentTabs, newTab]);
            handleChangeTab(newTab);
            setHaveTabsChanged(true);


            const tilesToDuplicate = dashboardTiles?.filter(
                (tile) => tile.tabUuid === tabToDuplicate.uuid,
            );

            if (tilesToDuplicate && tilesToDuplicate.length > 0) {

                const tileUuidMapping = new Map<string, string>();
                const duplicatedTiles = tilesToDuplicate.map((tile) => {
                    const newUuid = uuid4();
                    tileUuidMapping.set(tile.uuid, newUuid);
                    return {
                        ...tile,
                        uuid: newUuid,
                        tabUuid: newTab.uuid,
                    };
                });



                setDashboardTiles((currentTiles) => [
                    ...(currentTiles ?? []),
                    ...duplicatedTiles,
                ]);
                setHaveTilesChanged(true);


                const updatedFilters = produce(
                    dashboardFilters.dimensions,
                    (draft) => {
                        for (const filter of draft) {
                            if (!filter.tileTargets) continue;

                            for (const [oldUuid, newUuid] of tileUuidMapping) {
                                if (oldUuid in filter.tileTargets) {
                                    filter.tileTargets[newUuid] =
                                        filter.tileTargets[oldUuid];
                                }
                            }
                        }
                    },
                );


                setDashboardFilters({
                    ...dashboardFilters,
                    dimensions: updatedFilters,
                });
                setHaveFiltersChanged(true);



                const dateZoomMapping = [...tileUuidMapping].map(
                    ([fromTileUuid, toTileUuid]) => ({
                        fromTileUuid,
                        toTileUuid,
                    }),
                );
                const nextDateZoomConfig = copyDateZoomTileTargets(
                    dateZoomConfig,
                    dateZoomMapping,
                );
                if (nextDateZoomConfig !== dateZoomConfig) {
                    setDateZoomConfig(nextDateZoomConfig);
                }
            }
        }
        setDuplicatingTab(false);
        setTabToDuplicate(null);
    };

    return (
        <DragDropContext
            onDragEnd={(result) => {
                if (!result.destination) {
                    return;
                }
                const newTabs = cloneDeep(sortedTabs);
                const [reorderedTab] = newTabs.splice(result.source.index, 1);
                newTabs.splice(result.destination.index, 0, reorderedTab);
                newTabs.forEach((tab, idx) => {
                    tab.order = idx;
                });
                setDashboardTabs(newTabs);
                setHaveTabsChanged(true);
            }}
        >
            <Droppable droppableId="dashboard-tabs" direction="horizontal">
                {(provided) => (
                    <>
                        <div
                            {...provided.droppableProps}
                            ref={provided.innerRef}
                        >
                            <Tabs
                                value={activeTab?.uuid}
                                onChange={(e) => {
                                    const tab = sortedTabs?.find(
                                        (t) => t.uuid === e,
                                    );
                                    if (tab) {
                                        handleChangeTab(tab);
                                    }
                                }}
                                classNames={{
                                    root: styles.tabsRoot,
                                    list: styles.list,
                                    tab: styles.tab,
                                }}
                            >
                                <StickyWithDetection

                                    offset={
                                        isEditMode ? DASHBOARD_HEADER_HEIGHT : 0
                                    }
                                    onStuckChange={setIsHeaderStuck}
                                >
                                    <div
                                        className={styles.stickyTabsAndFilters}
                                        data-has-header-above={isEditMode}
                                        data-is-stuck={isHeaderStuck}
                                    >
                                        {sortedTabs &&
                                            sortedTabs?.length > 0 && (
                                                <Tabs.List px="lg">
                                                    {sortedTabs.map(
                                                        (tab, idx) => (
                                                            <DraggableTab
                                                                key={tab.uuid}
                                                                idx={idx}
                                                                tab={tab}
                                                                isEditMode={
                                                                    isEditMode
                                                                }
                                                                sortedTabs={
                                                                    sortedTabs
                                                                }
                                                                currentTabHasTiles={
                                                                    currentTabHasTiles
                                                                }
                                                                setEditingTab={
                                                                    setEditingTab
                                                                }
                                                                handleDeleteTab={
                                                                    handleDeleteTab
                                                                }
                                                                handleDuplicateTab={
                                                                    handleDuplicateTab
                                                                }
                                                                handleToggleTabHidden={
                                                                    handleToggleTabHidden
                                                                }
                                                                setDeletingTab={
                                                                    setDeletingTab
                                                                }
                                                            />
                                                        ),
                                                    )}

                                                    {provided.placeholder}

                                                    {isEditMode && (
                                                        <Tooltip
                                                            label={
                                                                !canAddTab
                                                                    ? shuziBiTranslate("lightdash:template_dc70a447ef27", {v0: String(maxTabsPerDashboard)})
                                                                    : 'Add a new tab'
                                                            }
                                                            disabled={canAddTab}
                                                        >
                                                            <Button
                                                                ml="sm"
                                                                size="sm"
                                                                fz="sm"
                                                                variant="subtle"
                                                                flex="0 0 auto"
                                                                disabled={
                                                                    !canAddTab
                                                                }
                                                                leftSection={
                                                                    <MantineIcon
                                                                        icon={
                                                                            IconPlus
                                                                        }
                                                                    />
                                                                }
                                                                onClick={() =>
                                                                    setAddingTab(
                                                                        true,
                                                                    )
                                                                }
                                                            > <ShuziBiText i18nKey="lightdash:ui_new_tab_b603464c" /> </Button>
                                                        </Tooltip>
                                                    )}
                                                </Tabs.List>
                                            )}


                                        <div className={styles.filtersBar}>
                                            {isFiltersCollapsed &&
                                            !isEditMode ? (
                                                <DashboardFiltersBarSummary
                                                    filtersCount={
                                                        totalFiltersCount
                                                    }
                                                    parametersCount={
                                                        totalParametersCount
                                                    }
                                                    dateZoomLabel={
                                                        isDateZoomDisabled
                                                            ? null
                                                            : getDateZoomSummaryLabel(
                                                                  dateZoomGranularity,
                                                                  getUiString,
                                                              )
                                                    }
                                                    onExpand={() =>
                                                        setIsFiltersCollapsed(
                                                            false,
                                                        )
                                                    }
                                                />
                                            ) : (
                                                <DashboardFiltersBar
                                                    isEditMode={isEditMode}
                                                    activeTabUuid={
                                                        activeTab?.uuid
                                                    }
                                                    hasTilesThatSupportFilters={
                                                        hasTilesThatSupportFilters
                                                    }
                                                    hasDashboardTiles={
                                                        !!hasDashboardTiles
                                                    }
                                                    parameters={
                                                        activeTabParameters
                                                    }
                                                    shadowedReservedNames={
                                                        shadowedReservedNames
                                                    }
                                                    parameterValues={
                                                        parameterValues
                                                    }
                                                    onParameterChange={
                                                        onParameterChange
                                                    }
                                                    onParameterClearAll={
                                                        onParameterClearAll
                                                    }
                                                    isParameterLoading={
                                                        isParameterLoading
                                                    }
                                                    missingRequiredParameters={
                                                        missingRequiredParameters
                                                    }
                                                    pinnedParameters={
                                                        pinnedParameters
                                                    }
                                                    onParameterPin={
                                                        onParameterPin
                                                    }
                                                    parameterOrder={
                                                        parameterOrder
                                                    }
                                                    onParameterReorder={
                                                        onParameterReorder
                                                    }
                                                    isDateZoomDisabled={
                                                        isDateZoomDisabled
                                                    }
                                                    onCollapse={() =>
                                                        setIsFiltersCollapsed(
                                                            true,
                                                        )
                                                    }
                                                />
                                            )}
                                        </div>
                                    </div>
                                </StickyWithDetection>

                                {showGuidedSetup && (
                                    <GuidedFilterSetupOverlay
                                        startOfWeek={
                                            project.data?.warehouseConnection
                                                ?.startOfWeek ?? undefined
                                        }
                                        onDismiss={() =>
                                            setIsGuidedSetupDismissed(true)
                                        }
                                    />
                                )}

                                <Group
                                    grow
                                    pb={dashboardGridBottomPadding}
                                    px="xs"
                                >
                                    <div
                                        ref={gridWrapperRef}
                                        className={[
                                            styles.tabGridContainer,
                                            showGridLines
                                                ? styles.gridLines
                                                : undefined,
                                            isInteracting
                                                ? styles.gridInteracting
                                                : undefined,
                                        ]
                                            .filter(Boolean)
                                            .join(' ')}
                                        style={
                                            showGridLines
                                                ? gridLineStyles
                                                : undefined
                                        }
                                    >
                                        {tabsEnabled
                                            ? visibleTabs
                                                  .filter((tab) =>
                                                      visitedTabs.has(tab.uuid),
                                                  )
                                                  .map((tab) => (
                                                      <Activity
                                                          key={tab.uuid}
                                                          mode={
                                                              activeTab?.uuid ===
                                                              tab.uuid
                                                                  ? 'visible'
                                                                  : 'hidden'
                                                          }
                                                          name={`dashboard-tab-${tab.name}`}
                                                      >
                                                          <TabGridPanel
                                                              key={tab.uuid}
                                                              tabUuid={tab.uuid}
                                                              tiles={
                                                                  tilesByTab.get(
                                                                      tab.uuid,
                                                                  ) ?? []
                                                              }
                                                              layouts={
                                                                  layoutsByTab.get(
                                                                      tab.uuid,
                                                                  ) ??
                                                                  EMPTY_LAYOUTS
                                                              }
                                                              isActive={
                                                                  activeTab?.uuid ===
                                                                  tab.uuid
                                                              }
                                                              isEditMode={
                                                                  isEditMode
                                                              }
                                                              locked={
                                                                  hasUnmetFilterRequirementsForCurrentTab
                                                              }
                                                              gridProps={
                                                                  gridProps
                                                              }
                                                              dashboardTabs={
                                                                  dashboardTabs
                                                              }
                                                              onDragStart={
                                                                  handleDragStart
                                                              }
                                                              onDragStop={
                                                                  handleDragStop
                                                              }
                                                              onResizeStart={
                                                                  handleResizeStart
                                                              }
                                                              onResizeStop={
                                                                  handleResizeStop
                                                              }
                                                              onBreakpointChange={
                                                                  handleBreakpointChange
                                                              }
                                                              onWidthChange={
                                                                  handleWidthChange
                                                              }
                                                              onDeleteTile={
                                                                  handleDeleteTile
                                                              }
                                                              onEditTile={
                                                                  handleEditTile
                                                              }
                                                              onAddTiles={
                                                                  handleAddTiles
                                                              }
                                                          />
                                                      </Activity>
                                                  ))
                                            :
                                              visibleTiles && (
                                                  <ErrorBoundary>
                                                      <ResponsiveGridLayout
                                                          {...gridProps}
                                                          containerPadding={
                                                              GRID_CONTAINER_PADDING
                                                          }
                                                          onDragStart={
                                                              handleDragStart
                                                          }
                                                          onDragStop={
                                                              handleDragStop
                                                          }
                                                          onResizeStart={
                                                              handleResizeStart
                                                          }
                                                          onResizeStop={
                                                              handleResizeStop
                                                          }
                                                          onBreakpointChange={
                                                              handleBreakpointChange
                                                          }
                                                          onWidthChange={
                                                              handleWidthChange
                                                          }
                                                          layouts={
                                                              allTilesLayouts
                                                          }
                                                      >
                                                          {visibleTiles.map(
                                                              (tile, idx) => (
                                                                  <div
                                                                      key={
                                                                          tile.uuid
                                                                      }
                                                                      data-tile-uuid={
                                                                          tile.uuid
                                                                      }
                                                                  >
                                                                      <TrackSection
                                                                          name={
                                                                              SectionName.DASHBOARD_TILE
                                                                          }
                                                                      >
                                                                          <GridTile
                                                                              locked={
                                                                                  hasUnmetFilterRequirementsForCurrentTab
                                                                              }
                                                                              index={
                                                                                  idx
                                                                              }
                                                                              isEditMode={
                                                                                  isEditMode
                                                                              }
                                                                              tile={
                                                                                  tile
                                                                              }
                                                                              onDelete={
                                                                                  handleDeleteTile
                                                                              }
                                                                              onEdit={
                                                                                  handleEditTile
                                                                              }
                                                                              tabs={
                                                                                  dashboardTabs
                                                                              }
                                                                              onAddTiles={
                                                                                  handleAddTiles
                                                                              }
                                                                          />
                                                                      </TrackSection>
                                                                  </div>
                                                              ),
                                                          )}
                                                      </ResponsiveGridLayout>
                                                  </ErrorBoundary>
                                              )}
                                    </div>
                                </Group>
                                {(!hasDashboardTiles ||
                                    !currentTabHasTiles) && (
                                    <EmptyStateNoTiles
                                        onAddTiles={handleAddTiles}
                                        onNewChart={onNewChart}
                                        emptyContainerType={
                                            dashboardTabs &&
                                            dashboardTabs.length
                                                ? 'tab'
                                                : 'dashboard'
                                        }
                                        isEditMode={isEditMode}
                                        setAddingTab={setAddingTab}
                                        activeTabUuid={activeTab?.uuid}
                                        dashboardTabs={dashboardTabs}
                                    />
                                )}
                                <AddTabModal
                                    onClose={() => setAddingTab(false)}
                                    opened={addingTab}
                                    onConfirm={(name) => {
                                        handleAddTab(name);
                                    }}
                                />
                                {tabToDuplicate && (
                                    <DuplicateTabModal
                                        tab={tabToDuplicate}
                                        onClose={() => {
                                            setDuplicatingTab(false);
                                            setTabToDuplicate(null);
                                        }}
                                        opened={isDuplicatingTab}
                                        onConfirm={handleConfirmDuplicateTab}
                                    />
                                )}
                                {activeTab && (
                                    <>
                                        <TabEditModal
                                            key={activeTab.uuid}
                                            tab={activeTab}
                                            onClose={() => setEditingTab(false)}
                                            opened={isEditingTab}
                                            onConfirm={(name, uuid) => {
                                                handleEditTab(name, uuid);
                                            }}
                                        />
                                        <TabDeleteModal
                                            tab={activeTab}
                                            dashboardTiles={dashboardTiles}
                                            dashboardTabs={dashboardTabs}
                                            dashboardUuid={dashboardUuid!}
                                            onClose={() =>
                                                setDeletingTab(false)
                                            }
                                            opened={
                                                isDeletingTab &&
                                                dashboardTabs?.length > 1
                                            }
                                            onDeleteTab={(uuid) => {
                                                handleDeleteTab(uuid);
                                            }}
                                            onMoveTile={handleEditTile}
                                        />
                                    </>
                                )}
                            </Tabs>
                        </div>
                    </>
                )}
            </Droppable>

            <ScrollToTop show={isHeaderStuck} bottom={scrollToTopBottom} />
        </DragDropContext>
    );
};

export default DashboardTabs;
