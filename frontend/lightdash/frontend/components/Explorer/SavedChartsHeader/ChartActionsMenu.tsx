// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import {
    ChartSourceType,
    ContentReviewContentType,
    ContentType,
    DashboardTileTypes,
    DirectAccessResourceType,
    FeatureFlags,
    ResourceViewItemType,
    type ResourceViewChartItem,
} from '@lightdash/common';
import { ActionIcon, Button, Box, Menu, Tooltip } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
    IconArrowsExchange,
    IconBell,
    IconCircleCheck,
    IconCircleCheckFilled,
    IconCirclesRelation,
    IconCode,
    IconCopy,
    IconDatabaseExport,
    IconDots,
    IconFolderSymlink,
    IconFolders,
    IconHistory,
    IconLayoutGridAdd,
    IconLink,
    IconPin,
    IconPinnedOff,
    IconSend,
    IconTrash,
    IconUsers,
} from '@tabler/icons-react';
import {
    lazy,
    useCallback,
    useMemo,
    useState,
    type FC,
    type ReactNode,
} from 'react';
import { AskAiAgentMenuItem } from '../../../ee/features/aiCopilot/components/AskAiAgentMenuItem/AskAiAgentMenuItem';
import {
    RequestReviewModal,
    useContentReviewEligibility,
} from '../../../ee/features/contentReview';
import ChartAsCodeModal from '../../../features/contentAsCode/components/ChartAsCodeModal';
import {
    DirectAccessModal,
    useCanManageDirectAccess,
    useDirectAccessAvailability,
} from '../../../features/directAccess';
import {
    selectHasUnsavedChanges,
    selectIsEditMode,
    selectSavedChart,
    selectUnsavedChartVersion,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { PromotionConfirmDialog } from '../../../features/promotion/components/PromotionConfirmDialog';
import {
    usePromoteChartDiffMutation,
    usePromoteMutation,
} from '../../../features/promotion/hooks/usePromoteChart';
import { ChartSchedulersModal } from '../../../features/scheduler';
import { type SchedulerDeepLink } from '../../../features/scheduler/hooks/useSchedulerDeepLink';
import { SyncModal as GoogleSheetsSyncModal } from '../../../features/sync/components';
import { useChartViewStats } from '../../../hooks/chart/useChartViewStats';
import { useChartPinningMutation } from '../../../hooks/pinning/useChartPinningMutation';
import { useChartPermissions } from '../../../hooks/useChartPermissions';
import { useContentAction } from '../../../hooks/useContent';
import { useContentAuthoringEnabled } from '../../../hooks/useContentAuthoringEnabled';
import {
    useUnverifyChartMutation,
    useVerifyChartMutation,
} from '../../../hooks/useContentVerification';
import { useExplorerQuery } from '../../../hooks/useExplorerQuery';
import { useProject } from '../../../hooks/useProject';
import { useProjectUrlIdentifier } from '../../../hooks/useProjectRoute';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import { Can } from '../../../providers/Ability';
import useApp from '../../../providers/App/useApp';
import ContentSlugRenameModal from '../../common/ContentSlugRenameModal/ContentSlugRenameModal';
import MantineIcon from '../../common/MantineIcon';
import ChartDeleteModal from '../../common/modal/ChartDeleteModal';
import ChartDuplicateModal from '../../common/modal/ChartDuplicateModal';
import MoveChartThatBelongsToDashboardModal from '../../common/modal/MoveChartThatBelongsToDashboardModal';
import TransferItemsModal from '../../common/TransferItemsModal/TransferItemsModal';
import AddTilesToDashboardModal from '../../SavedDashboards/AddTilesToDashboardModal';

const ChangeChartExploreModal = lazy(
    () => import('../../common/modal/ChangeChartExploreModal'),
);





const verifyTourAction = {
    'data-tour-anchor': 'verify-chart',
    'data-tour-hint': 'Verify the chart',
    'data-tour-scope': 'manage:ContentVerification',
    'data-tour-covers': 'view:ContentVerification',
    'data-tour-step': '2',
    'data-tour-route': '/projects/:projectUuid/saved/:savedQueryUuid',
    'data-tour-label': 'Click Verify',
    'data-tour-title': 'Verify a chart',
    'data-tour-interactive': 'true',
    'data-tour-via':
        '[data-tour-nav="browse"] >> [data-tour-nav="all-charts"] >> [data-tour-anchor="chart-row"][data-tour-value="Orders over time"] >> [data-tour-anchor="chart-actions"]',
    'data-tour-docs':
        'explore/verified-content.mdx#verifying-a-chart-or-dashboard:1',
};

export type ChartActionsHost = 'page' | 'modal';

type Props = {
    children?: ReactNode;
    withLabel?: boolean;





    host: ChartActionsHost;
    onOpenVersionHistory: () => void;
    onDeleted: () => void;

    onMovedToSpace?: () => void;

    onSlugRenamed?: (slug: string) => void;

    schedulerDeepLink?: SchedulerDeepLink | null;
};






const ChartActionsMenu: FC<Props> = ({
    children,
    host,
    withLabel = false,
    onOpenVersionHistory,
    onDeleted,
    onMovedToSpace,
    onSlugRenamed,
    schedulerDeepLink = null,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const authoringEnabled = useContentAuthoringEnabled();
    const { data: changeChartExploreFlag } = useServerFeatureFlag(
        FeatureFlags.ChangeChartExplore,
    );
    const changeChartExploreEnabled = changeChartExploreFlag?.enabled === true;

    const projectUuid = useProjectUuid();
    const projectUrlIdentifier = useProjectUrlIdentifier();
    const { data: project } = useProject(projectUuid);
    const { user, health } = useApp();

    const savedChart = useExplorerSelector(selectSavedChart);
    const isEditMode = useExplorerSelector(selectIsEditMode);
    const hasUnsavedChanges = useExplorerSelector(selectHasUnsavedChanges);
    const unsavedChartVersion = useExplorerSelector(selectUnsavedChartVersion);
    const { query } = useExplorerQuery();
    const itemsMap = query.data?.fields;

    const { mutate: promoteChart } = usePromoteMutation();
    const {
        mutate: getPromoteChartDiff,
        data: promoteChartDiff,
        reset: resetPromoteChartDiff,
        isLoading: promoteChartDiffLoading,
    } = usePromoteChartDiffMutation();

    const isPinned = Boolean(savedChart?.pinnedListUuid);
    const { mutate: togglePinChart } = useChartPinningMutation();
    const onChartPinning = useCallback(() => {
        if (!savedChart) return;
        togglePinChart({ uuid: savedChart.uuid });
    }, [savedChart, togglePinChart]);

    const [isMovingChart, setIsMovingChart] = useState(false);
    const [isDeleteModalOpen, deleteModalHandlers] = useDisclosure();
    const [isScheduledDeliveriesModalOpen, scheduledDeliveriesModalHandlers] =
        useDisclosure(schedulerDeepLink?.modal === 'scheduledDeliveries');
    const [isThresholdAlertsModalOpen, thresholdAlertsModalHandlers] =
        useDisclosure(schedulerDeepLink?.modal === 'thresholdAlerts');
    const [isSyncWithGoogleSheetsModalOpen, syncWithGoogleSheetsModalHandlers] =
        useDisclosure(schedulerDeepLink?.modal === 'googleSheetsSync');

    const [initialSchedulerUuid, setInitialSchedulerUuid] = useState(
        schedulerDeepLink?.schedulerUuid ?? undefined,
    );
    const [initialThresholdUuid, setInitialThresholdUuid] = useState(
        schedulerDeepLink?.thresholdUuid ?? undefined,
    );
    const [isAddToDashboardModalOpen, addToDashboardModalHandlers] =
        useDisclosure();
    const [isChartDuplicateModalOpen, chartDuplicateModalHandlers] =
        useDisclosure();
    const [isChangeExploreModalOpen, changeExploreModalHandlers] =
        useDisclosure();
    const [isDirectAccessModalOpen, directAccessModalHandlers] =
        useDisclosure(false);
    const directAccessAvailability = useDirectAccessAvailability();
    const [isRequestReviewModalOpen, requestReviewModalHandlers] =
        useDisclosure(false);
    const contentReview = useContentReviewEligibility({
        projectUuid,
        contentType: ContentReviewContentType.CHART,
        contentUuid: savedChart?.uuid,
        spaceUuid: savedChart?.spaceUuid,
    });
    const canManageChartAccess = useCanManageDirectAccess({
        projectUuid,
        spaceUuid: savedChart?.spaceUuid ?? null,
        createdByUserUuid: null,
        access: savedChart?.access ?? [],
        grantRoles: [],
    });
    const [isTransferToSpaceModalOpen, transferToSpaceModalHandlers] =
        useDisclosure();
    const [isChartAsCodeModalOpen, chartAsCodeModalHandlers] = useDisclosure();
    const [isChartSlugRenameModalOpen, chartSlugRenameModalHandlers] =
        useDisclosure();

    const { mutateAsync: contentAction, isLoading: isContentActionLoading } =
        useContentAction(projectUuid);
    const chartViewStats = useChartViewStats(savedChart?.uuid);
    const chartBelongsToDashboard = !!savedChart?.dashboardUuid;

    const hasGoogleDriveEnabled =
        health.data?.auth.google.oauth2ClientId !== undefined &&
        health.data?.auth.google.googleDriveApiKey !== undefined;

    const {
        canManageChart: userCanManageChart,
        canManageChartViaSpace: userCanManageChartViaSpace,
        canViewContentAsCode: userCanViewContentAsCode,
        canPromoteChart: userCanPromoteChart,
        canManageExplore: userCanManageExplore,
        canCreateDeliveriesAndAlerts: userCanCreateDeliveriesAndAlerts,
        canManageContentVerification,
        canPinChart: userCanPinChart,
    } = useChartPermissions(savedChart);

    const canAuthorChart = authoringEnabled && userCanManageChart;
    const canManageStandaloneChart = canAuthorChart && !chartBelongsToDashboard;
    const canDuplicateChart = canManageStandaloneChart && !hasUnsavedChanges;
    const canMoveDashboardChartToSpace =
        authoringEnabled &&
        host === 'page' &&
        userCanManageChartViaSpace &&
        chartBelongsToDashboard;
    const canChangeExplore =
        canAuthorChart && host === 'page' && changeChartExploreEnabled;
    const canPromoteChart = authoringEnabled && userCanPromoteChart;

    const { mutate: verifyChart } = useVerifyChartMutation();
    const { mutate: unverifyChart } = useUnverifyChartMutation();

    const isChartVerified =
        savedChart?.verification !== null &&
        savedChart?.verification !== undefined;

    const promoteDisabled = !(
        project?.upstreamProjectUuid !== undefined && userCanPromoteChart
    );

    const showChartActions =
        userCanManageChart ||
        userCanCreateDeliveriesAndAlerts ||
        userCanManageExplore ||
        userCanViewContentAsCode;

    const transferItems = useMemo<ResourceViewChartItem[]>(
        () =>
            savedChart && chartViewStats.data
                ? [
                      {
                          data: {
                              ...savedChart,
                              firstViewedAt: chartViewStats.data.firstViewedAt,
                              views: chartViewStats.data.views,
                          },
                          type: ResourceViewItemType.CHART,
                      },
                  ]
                : [],
        [savedChart, chartViewStats.data],
    );

    if (!savedChart) return null;
    if (!showChartActions) {

        if (!withLabel) return null;
        return (
            <Menu position="bottom" withArrow>
                <Menu.Target>
                    <Button
                        variant="subtle"
                        aria-label={shuziBiTranslate("lightdash:ui_chart_actions_8e966352")}
                        leftSection={<MantineIcon icon={IconDots} />}
                    > <ShuziBiText i18nKey="lightdash:ui_more_2b605d42" /> </Button>
                </Menu.Target>
                <Menu.Dropdown>{children}</Menu.Dropdown>
            </Menu>
        );
    }

    return (
        <>
            <Menu
                position="bottom"
                returnFocus={!isDirectAccessModalOpen}
                withArrow
                width={200}
                disabled={!unsavedChartVersion.tableName}
            >
                <Menu.Dropdown
                    mah="calc(100dvh - 24px)"
                    style={{ overflowY: 'auto' }}
                >
                    {children}
                    <AskAiAgentMenuItem
                        projectUuid={projectUuid}
                        chartUuid={savedChart.uuid}
                        clickedFrom="saved_chart_header"
                    />
                    <Menu.Label><ShuziBiText i18nKey="lightdash:ui_manage_23deaf7c" /></Menu.Label>
                    {canDuplicateChart && (
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconCopy} />}
                            onClick={chartDuplicateModalHandlers.open}
                        > <ShuziBiText i18nKey="lightdash:ui_duplicate_90b603b8" /> </Menu.Item>
                    )}
                    {canManageStandaloneChart && (
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconLayoutGridAdd} />
                            }
                            onClick={addToDashboardModalHandlers.open}
                        > <ShuziBiText i18nKey="lightdash:ui_add_to_dashboard_9340778a" /> </Menu.Item>
                    )}
                    {canMoveDashboardChartToSpace && (
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconFolders} />}
                            onClick={() => setIsMovingChart(true)}
                        > <ShuziBiText i18nKey="lightdash:ui_move_to_space_b1a3017e" /> </Menu.Item>
                    )}
                    {contentReview.canRequest && !hasUnsavedChanges && (
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconSend} />}
                            onClick={requestReviewModalHandlers.open}
                        > <ShuziBiText i18nKey="lightdash:ui_request_review_e55e9a27" /> </Menu.Item>
                    )}
                    {!chartBelongsToDashboard && userCanPinChart && (
                        <Menu.Item
                            component="button"
                            role="menuitem"
                            leftSection={
                                <MantineIcon
                                    icon={isPinned ? IconPinnedOff : IconPin}
                                />
                            }
                            onClick={onChartPinning}
                        >
                            {isPinned
                                ? 'Unpin from homepage'
                                : 'Pin to homepage'}
                        </Menu.Item>
                    )}
                    {directAccessAvailability.isAvailable &&
                        canManageChartAccess &&
                        !chartBelongsToDashboard && (
                            <Menu.Item
                                leftSection={<MantineIcon icon={IconUsers} />}
                                onClick={directAccessModalHandlers.open}
                            > <ShuziBiText i18nKey="lightdash:ui_share_2ec7b25e" /> </Menu.Item>
                        )}
                    {canManageStandaloneChart && (
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconFolderSymlink} />
                            }
                            onClick={transferToSpaceModalHandlers.open}
                        > <ShuziBiText i18nKey="lightdash:ui_move_chart_9c7d8947" /> </Menu.Item>
                    )}
                    {userCanManageChart && (
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconHistory} />}
                            onClick={onOpenVersionHistory}
                        > <ShuziBiText i18nKey="lightdash:ui_version_history_26c628bd" /> </Menu.Item>
                    )}

                    {canChangeExplore && (
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconArrowsExchange} />
                            }
                            onClick={changeExploreModalHandlers.open}
                        > <ShuziBiText i18nKey="lightdash:ui_change_explore_00f8c017" /> </Menu.Item>
                    )}
                    {canPromoteChart && (
                        <Tooltip
                            label={shuziBiTranslate("lightdash:ui_you_must_enable_first_an_upstream_project_in_settings_data_ops_195a8ec2")}
                            disabled={!promoteDisabled}
                        >
                            <div>
                                <Menu.Item
                                    disabled={promoteDisabled}
                                    leftSection={
                                        <MantineIcon
                                            icon={IconDatabaseExport}
                                        />
                                    }
                                    onClick={() =>
                                        getPromoteChartDiff(savedChart.uuid)
                                    }
                                > <ShuziBiText i18nKey="lightdash:ui_promote_chart_7f2ce9fa" /> </Menu.Item>
                            </div>
                        </Tooltip>
                    )}
                    {canManageContentVerification && (
                        <Menu.Item
                            {...(isChartVerified ? {} : verifyTourAction)}
                            leftSection={
                                isChartVerified ? (
                                    <IconCircleCheckFilled
                                        size={18}
                                        color="var(--mantine-color-green-6)"
                                    />
                                ) : (
                                    <IconCircleCheck size={18} />
                                )
                            }
                            onClick={() => {
                                if (isChartVerified) {
                                    unverifyChart(savedChart.uuid);
                                } else {
                                    verifyChart(savedChart.uuid);
                                }
                            }}
                        >
                            {isChartVerified ? 'Remove verification' : 'Verify'}
                        </Menu.Item>
                    )}

                    {(userCanViewContentAsCode || canAuthorChart) && (
                        <>
                            <Menu.Divider />
                            <Menu.Label><ShuziBiText i18nKey="lightdash:ui_content_as_code_883643d1" /></Menu.Label>
                            {userCanViewContentAsCode && (
                                <Menu.Item
                                    leftSection={
                                        <MantineIcon icon={IconCode} />
                                    }
                                    onClick={chartAsCodeModalHandlers.open}
                                > <ShuziBiText i18nKey="lightdash:ui_view_as_code_ee976afe" /> </Menu.Item>
                            )}
                            {canAuthorChart && (
                                <Menu.Item
                                    leftSection={
                                        <MantineIcon icon={IconLink} />
                                    }
                                    onClick={chartSlugRenameModalHandlers.open}
                                > <ShuziBiText i18nKey="lightdash:ui_change_url_slug_c409554c" /> </Menu.Item>
                            )}
                        </>
                    )}

                    <Menu.Divider />
                    <Menu.Label><ShuziBiText i18nKey="lightdash:ui_integrations_641fb752" /></Menu.Label>
                    {userCanCreateDeliveriesAndAlerts && (
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconSend} />}
                            onClick={scheduledDeliveriesModalHandlers.open}
                        > <ShuziBiText i18nKey="lightdash:ui_scheduled_deliveries_8653fbef" /> </Menu.Item>
                    )}
                    {userCanCreateDeliveriesAndAlerts && (
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconBell} />}
                            onClick={thresholdAlertsModalHandlers.open}
                        > <ShuziBiText i18nKey="lightdash:ui_alerts_f0d6c55d" /> </Menu.Item>
                    )}
                    {hasGoogleDriveEnabled &&
                        userCanCreateDeliveriesAndAlerts && (
                            <Can
                                I="manage"
                                this={subject('GoogleSheets', {
                                    organizationUuid:
                                        user.data?.organizationUuid,
                                    projectUuid,
                                })}
                            >
                                <Menu.Item
                                    leftSection={
                                        <MantineIcon
                                            icon={IconCirclesRelation}
                                        />
                                    }
                                    onClick={
                                        syncWithGoogleSheetsModalHandlers.open
                                    }
                                > <ShuziBiText i18nKey="lightdash:ui_google_sheets_sync_1e1069f9" /> </Menu.Item>
                            </Can>
                        )}

                    {userCanManageChart && (
                        <>
                            <Menu.Divider />
                            <Box>
                                <Menu.Item
                                    leftSection={
                                        <MantineIcon
                                            icon={IconTrash}
                                            color="red"
                                        />
                                    }
                                    color="red"
                                    data-tour-anchor="delete-chart"
                                    data-tour-hint="Delete the chart"
                                    onClick={deleteModalHandlers.open}
                                > <ShuziBiText i18nKey="lightdash:ui_delete_3dbe79b1" /> </Menu.Item>
                            </Box>
                        </>
                    )}
                </Menu.Dropdown>
                <Menu.Target>
                    {withLabel ? (
                        <Button
                            variant="subtle"
                            aria-label={shuziBiTranslate("lightdash:ui_chart_actions_8e966352")}
                            leftSection={<MantineIcon icon={IconDots} />}
                        > <ShuziBiText i18nKey="lightdash:ui_more_2b605d42" /> </Button>
                    ) : (
                        <ActionIcon
                            variant="default"
                            aria-label={shuziBiTranslate("lightdash:ui_chart_actions_8e966352")}
                            disabled={!unsavedChartVersion.tableName}

                            data-tour-anchor="chart-actions"
                            data-tour-hint="Open the chart's actions"
                        >
                            <MantineIcon icon={IconDots} />
                        </ActionIcon>
                    )}
                </Menu.Target>
            </Menu>

            {isAddToDashboardModalOpen && projectUuid && (
                <AddTilesToDashboardModal
                    isOpen={isAddToDashboardModalOpen}
                    projectUuid={projectUuid}
                    uuid={savedChart.uuid}
                    dashboardTileType={DashboardTileTypes.SAVED_CHART}
                    onClose={addToDashboardModalHandlers.close}
                />
            )}
            {isDeleteModalOpen && (
                <ChartDeleteModal
                    uuid={savedChart.uuid}
                    opened={isDeleteModalOpen}
                    onClose={deleteModalHandlers.close}
                    onConfirm={() => {
                        deleteModalHandlers.close();
                        onDeleted();
                    }}
                />
            )}
            {isSyncWithGoogleSheetsModalOpen && (
                <GoogleSheetsSyncModal
                    chartUuid={savedChart.uuid}
                    opened={isSyncWithGoogleSheetsModalOpen}
                    onClose={syncWithGoogleSheetsModalHandlers.close}
                />
            )}
            {isScheduledDeliveriesModalOpen && (
                <ChartSchedulersModal
                    chartUuid={savedChart.uuid}
                    name={savedChart.name}
                    itemsMap={itemsMap}
                    isOpen={isScheduledDeliveriesModalOpen}
                    onClose={() => {
                        scheduledDeliveriesModalHandlers.close();
                        setInitialSchedulerUuid(undefined);
                    }}
                    initialSchedulerUuid={initialSchedulerUuid}
                />
            )}
            {isThresholdAlertsModalOpen && (
                <ChartSchedulersModal
                    chartUuid={savedChart.uuid}
                    name={savedChart.name}
                    isThresholdAlert
                    itemsMap={itemsMap}
                    isOpen={isThresholdAlertsModalOpen}
                    onClose={() => {
                        thresholdAlertsModalHandlers.close();
                        setInitialThresholdUuid(undefined);
                    }}
                    initialSchedulerUuid={initialThresholdUuid}
                />
            )}
            {host === 'page' && onMovedToSpace && (
                <MoveChartThatBelongsToDashboardModal
                    className={'non-draggable'}
                    projectUuid={projectUuid}
                    uuid={savedChart.uuid}
                    name={savedChart.name}
                    spaceUuid={savedChart.spaceUuid}
                    spaceName={savedChart.spaceName}
                    opened={isMovingChart}
                    onClose={() => setIsMovingChart(false)}
                    onConfirm={onMovedToSpace}
                />
            )}
            {isChartDuplicateModalOpen && (
                <ChartDuplicateModal
                    opened={isChartDuplicateModalOpen}
                    uuid={savedChart.uuid}
                    onClose={chartDuplicateModalHandlers.close}
                    onConfirm={chartDuplicateModalHandlers.close}
                />
            )}
            {(promoteChartDiff || promoteChartDiffLoading) && (
                <PromotionConfirmDialog
                    type={'chart'}
                    resourceName={savedChart.name}
                    promotionChanges={promoteChartDiff}
                    onClose={resetPromoteChartDiff}
                    onConfirm={() => promoteChart(savedChart.uuid)}
                />
            )}
            {isDirectAccessModalOpen && projectUuid && (
                <DirectAccessModal
                    opened={isDirectAccessModalOpen}
                    onClose={directAccessModalHandlers.close}
                    projectUuid={projectUuid}
                    resource={{
                        resourceType: DirectAccessResourceType.CHART,
                        resourceUuid: savedChart.uuid,
                        name: savedChart.name,
                    }}
                />
            )}
            {isRequestReviewModalOpen && projectUuid && (
                <RequestReviewModal
                    projectUuid={projectUuid}
                    contentType={ContentReviewContentType.CHART}
                    contentUuid={savedChart.uuid}
                    contentName={savedChart.name}
                    opened={isRequestReviewModalOpen}
                    onClose={requestReviewModalHandlers.close}
                />
            )}
            {isTransferToSpaceModalOpen && projectUuid && (
                <TransferItemsModal
                    projectUuid={projectUuid}
                    opened={isTransferToSpaceModalOpen}
                    items={transferItems}
                    isLoading={isMovingChart || isContentActionLoading}
                    onClose={transferToSpaceModalHandlers.close}
                    onConfirm={async (newSpaceUuid) => {
                        if (!newSpaceUuid) {
                            throw new Error('No space uuid provided');
                        }
                        await contentAction({
                            action: {
                                type: 'move',
                                targetSpaceUuid: newSpaceUuid,
                            },
                            item: {
                                uuid: savedChart.uuid,
                                contentType: ContentType.CHART,
                                source: ChartSourceType.DBT_EXPLORE,
                            },
                        });
                        transferToSpaceModalHandlers.close();
                    }}
                />
            )}
            {isChangeExploreModalOpen &&
                projectUuid &&
                savedChart.tableName && (
                    <ChangeChartExploreModal
                        opened={isChangeExploreModalOpen}
                        onClose={changeExploreModalHandlers.close}
                        projectUuid={projectUuid}
                        chartUuid={savedChart.uuid}
                        currentExploreName={savedChart.tableName}
                        hasUnsavedChanges={hasUnsavedChanges && isEditMode}
                    />
                )}
            {projectUuid && (
                <ChartAsCodeModal
                    opened={isChartAsCodeModalOpen}
                    onClose={chartAsCodeModalHandlers.close}
                    projectUuid={projectUuid}
                    chartUuid={savedChart.uuid}
                    hasUnsavedChanges={hasUnsavedChanges && isEditMode}
                />
            )}
            {isChartSlugRenameModalOpen && projectUuid && (
                <ContentSlugRenameModal
                    resourceType={ContentType.CHART}
                    opened={isChartSlugRenameModalOpen}
                    onClose={chartSlugRenameModalHandlers.close}
                    onRenamed={(slug) => {
                        chartSlugRenameModalHandlers.close();
                        onSlugRenamed?.(slug);
                    }}
                    projectUuid={projectUuid}
                    projectUrlIdentifier={projectUrlIdentifier}
                    currentSlug={savedChart.slug}
                />
            )}
        </>
    );
};

export default ChartActionsMenu;
