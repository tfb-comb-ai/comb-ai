// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DashboardTileTypes,
    FeatureFlags,
    type Dashboard,
} from '@lightdash/common';
import {
    Button,
    Group,
    Menu,
    Text,
    Tooltip,
    type ButtonProps,
} from '@mantine/core';
import {
    IconAppWindow,
    IconChartBar,
    IconHeading,
    IconInfoCircle,
    IconMarkdown,
    IconNewSection,
    IconPlus,
    IconVideo,
} from '@tabler/icons-react';
import { useCallback, useMemo, useState, type FC } from 'react';
import { useNavigate } from 'react-router';
import useDashboardStorage from '../../hooks/dashboard/useDashboardStorage';
import { useOptionalProjectRoute } from '../../hooks/useProjectRoute';
import { useProjectUuid } from '../../hooks/useProjectUuid';
import { useServerFeatureFlag } from '../../hooks/useServerOrClientFeatureFlag';
import useApp from '../../providers/App/useApp';
import useDashboardContext from '../../providers/Dashboard/useDashboardContext';
import MantineIcon from '../common/MantineIcon';
import AddChartTilesModal from './TileForms/AddChartTilesModal';
import { TileAddModal } from './TileForms/TileAddModal';

type Props = {
    onAddTiles: (
        tiles: Dashboard['tiles'][number][],

        tileUuidMapping?: Record<string, string>,
    ) => void;
    setAddingTab: (value: React.SetStateAction<boolean>) => void;
    activeTabUuid?: string;
    dashboardTabs?: Dashboard['tabs'];
    allowedTileTypes?: DashboardTileTypes[];
    spaceUuid?: string;
    maxSelectedValues?: number;


    onNewChart?: () => void;
} & Pick<ButtonProps, 'disabled' | 'radius'>;

const AddTileButton: FC<Props> = ({
    onAddTiles,
    setAddingTab,
    disabled,
    activeTabUuid,
    dashboardTabs,
    radius,
    allowedTileTypes,
    spaceUuid,
    maxSelectedValues,
    onNewChart,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [addTileType, setAddTileType] = useState<DashboardTileTypes>();
    const [isAddChartTilesModalOpen, setIsAddChartTilesModalOpen] =
        useState<boolean>(false);
    const dashboardTiles = useDashboardContext((c) => c.dashboardTiles);
    const dashboardFilters = useDashboardContext((c) => c.dashboardFilters);
    const haveTilesChanged = useDashboardContext((c) => c.haveTilesChanged);
    const haveFiltersChanged = useDashboardContext((c) => c.haveFiltersChanged);
    const dashboard = useDashboardContext((c) => c.dashboard);

    const { storeDashboard } = useDashboardStorage();
    const navigate = useNavigate();
    const projectRoute = useOptionalProjectRoute();
    const { health } = useApp();
    const dataAppsFlag = useServerFeatureFlag(FeatureFlags.EnableDataApps);
    const dataAppsEnabled = dataAppsFlag.data?.enabled === true;
    const isTileTypeAllowed = useCallback(
        (tileType: DashboardTileTypes) =>
            !allowedTileTypes || allowedTileTypes.includes(tileType),
        [allowedTileTypes],
    );
    const showSavedCharts = isTileTypeAllowed(DashboardTileTypes.SAVED_CHART);
    const showNewChart = onNewChart !== undefined || !allowedTileTypes;
    const showDataApps =
        dataAppsEnabled && isTileTypeAllowed(DashboardTileTypes.DATA_APP);
    const showMarkdown = isTileTypeAllowed(DashboardTileTypes.MARKDOWN);
    const showLoom = false; // SHUZI-PATCH
    const showTabs = !allowedTileTypes;
    const showHeading = isTileTypeAllowed(DashboardTileTypes.HEADING);


    const currentTabTilesCount = useMemo(() => {
        if (!dashboardTiles) return 0;
        if (!activeTabUuid) return dashboardTiles.length;
        return dashboardTiles.filter((tile) => tile.tabUuid === activeTabUuid)
            .length;
    }, [dashboardTiles, activeTabUuid]);


    const maxTilesPerTab = health.data?.dashboard?.maxTilesPerTab || 50;
    const maxTabsPerDashboard =
        health.data?.dashboard?.maxTabsPerDashboard || 20;


    const currentTabsCount = useMemo(() => {
        return dashboardTabs ? dashboardTabs.length : 1;
    }, [dashboardTabs]);


    const canAddTile = useMemo(() => {
        return currentTabTilesCount < maxTilesPerTab;
    }, [currentTabTilesCount, maxTilesPerTab]);


    const canAddTab = useMemo(() => {
        return currentTabsCount < maxTabsPerDashboard;
    }, [currentTabsCount, maxTabsPerDashboard]);

    const onAddTile = useCallback(
        (tile: Dashboard['tiles'][number]) => {
            onAddTiles([tile]);
        },
        [onAddTiles],
    );
    const projectUuid = useProjectUuid();
    const projectUrlIdentifier =
        projectRoute?.projectUrlIdentifier ?? projectUuid;

    return (
        <>
            {canAddTile ? (
                <Menu position="bottom" withArrow width={200}>
                    <Menu.Target>
                        <Button
                            size="xs"
                            variant="default"
                            radius={radius}
                            disabled={disabled}
                            leftSection={<MantineIcon icon={IconPlus} />}
                            data-tour-anchor="add-tile"
                            data-tour-hint="Click Add tile"
                        > <ShuziBiText i18nKey="lightdash:ui_add_tile_fa8361bc" /> </Button>
                    </Menu.Target>
                    <Menu.Dropdown>
                        <Menu.Label><ShuziBiText i18nKey="lightdash:native_filters_config_tilesTab" /></Menu.Label>
                        {showSavedCharts && (
                            <Menu.Item
                                onClick={() =>
                                    setIsAddChartTilesModalOpen(true)
                                }
                                leftSection={
                                    <MantineIcon icon={IconChartBar} />
                                }
                                data-tour-anchor="add-saved-chart"
                                data-tour-hint="Choose Saved chart"
                            > <ShuziBiText i18nKey="lightdash:ui_saved_chart_f46dc1f0" /> </Menu.Item>
                        )}

                        {showNewChart && (
                            <Menu.Item
                                onClick={() => {
                                    if (onNewChart) {



                                        onNewChart();
                                        return;
                                    }
                                    storeDashboard(
                                        dashboardTiles,
                                        dashboardFilters,
                                        haveTilesChanged,
                                        haveFiltersChanged,
                                        dashboard?.uuid,
                                        dashboard?.name,
                                        activeTabUuid,
                                        dashboardTabs,
                                        dashboard?.slug,
                                    );
                                    void navigate(
                                        `/projects/${projectUrlIdentifier}/tables`,
                                    );
                                }}
                                leftSection={<MantineIcon icon={IconPlus} />}
                            >
                                <Group gap="xxs">
                                    <Text fz="sm"><ShuziBiText i18nKey="lightdash:ui_new_chart_65455440" /></Text>
                                    <Tooltip
                                        label={
                                            onNewChart
                                                ? 'Build a new chart and add it to this dashboard'
                                                : 'Charts generated from here are exclusive to this dashboard'
                                        }
                                    >
                                        <MantineIcon
                                            icon={IconInfoCircle}
                                            color="dimmed"
                                        />
                                    </Tooltip>
                                </Group>
                            </Menu.Item>
                        )}

                        {showDataApps && (
                            <Menu.Item
                                onClick={() =>
                                    setAddTileType(DashboardTileTypes.DATA_APP)
                                }
                                leftSection={
                                    <MantineIcon icon={IconAppWindow} />
                                }
                            > <ShuziBiText i18nKey="lightdash:ui_data_app_47c843e6" /> </Menu.Item>
                        )}

                        {showMarkdown && (
                            <Menu.Item
                                onClick={() =>
                                    setAddTileType(DashboardTileTypes.MARKDOWN)
                                }
                                leftSection={
                                    <MantineIcon icon={IconMarkdown} />
                                }
                            > <ShuziBiText i18nKey="lightdash:ui_markdown_6fc8eab5" /> </Menu.Item>
                        )}

                        {showLoom && (
                            <Menu.Item
                                onClick={() =>
                                    setAddTileType(DashboardTileTypes.LOOM)
                                }
                                leftSection={<MantineIcon icon={IconVideo} />}
                            > <ShuziBiText i18nKey="lightdash:ui_loom_video_ba357618" /> </Menu.Item>
                        )}

                        {(showTabs || showHeading) && <Menu.Divider />}

                        {(showTabs || showHeading) && (
                            <Menu.Label><ShuziBiText i18nKey="lightdash:ui_elements_bd3c650b" /></Menu.Label>
                        )}
                        {showTabs && (
                            <Menu.Item
                                onClick={() => setAddingTab(true)}
                                leftSection={
                                    <MantineIcon icon={IconNewSection} />
                                }
                            > <ShuziBiText i18nKey="lightdash:ui_tab_4bae05ec" /> </Menu.Item>
                        )}

                        {showHeading && (
                            <Menu.Item
                                onClick={() =>
                                    setAddTileType(DashboardTileTypes.HEADING)
                                }
                                leftSection={<MantineIcon icon={IconHeading} />}
                            > <ShuziBiText i18nKey="lightdash:ui_heading_cd09065d" /> </Menu.Item>
                        )}
                    </Menu.Dropdown>
                </Menu>
            ) : canAddTab ? (
                <Group gap="xs" wrap="nowrap">
                    <Tooltip
                        label={shuziBiTranslate("lightdash:template_d04afcf45356", {v0: String(maxTilesPerTab)})}
                    >
                        <span>
                            <Button
                                size="xs"
                                variant="default"
                                radius={radius}
                                disabled
                                leftSection={<MantineIcon icon={IconPlus} />}
                            > <ShuziBiText i18nKey="lightdash:ui_add_tile_fa8361bc" /> </Button>
                        </span>
                    </Tooltip>
                    <Button
                        size="xs"
                        variant="default"
                        radius={radius}
                        disabled={disabled}
                        onClick={() => setAddingTab(true)}
                        leftSection={<MantineIcon icon={IconNewSection} />}
                    > <ShuziBiText i18nKey="lightdash:ui_add_tab_ac570852" /> </Button>
                </Group>
            ) : (
                <Tooltip
                    label={shuziBiTranslate("lightdash:template_fe9b6368632e", {v0: String(maxTilesPerTab), v1: String(maxTabsPerDashboard)})}
                >
                    <span>
                        <Button
                            size="xs"
                            variant="default"
                            radius={radius}
                            disabled
                            leftSection={<MantineIcon icon={IconPlus} />}
                        > <ShuziBiText i18nKey="lightdash:ui_add_tile_fa8361bc" /> </Button>
                    </span>
                </Tooltip>
            )}

            {isAddChartTilesModalOpen && (
                <AddChartTilesModal
                    onClose={() => setIsAddChartTilesModalOpen(false)}
                    onAddTiles={onAddTiles}
                    spaceUuid={spaceUuid}
                    maxSelectedValues={maxSelectedValues}
                />
            )}

            {addTileType === DashboardTileTypes.MARKDOWN ||
            addTileType === DashboardTileTypes.LOOM ||
            addTileType === DashboardTileTypes.HEADING ||
            addTileType === DashboardTileTypes.DATA_APP ? (
                <TileAddModal
                    opened={!!addTileType}
                    type={addTileType}
                    onClose={() => setAddTileType(undefined)}
                    onConfirm={(tile) => {
                        onAddTile(tile);
                        setAddTileType(undefined);
                    }}
                />
            ) : null}
        </>
    );
};

export default AddTileButton;
