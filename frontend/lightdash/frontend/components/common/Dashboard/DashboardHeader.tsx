// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { DashboardHistoryControls } from "@/lightdash/adapter/history"; // SHUZI-PATCH
import { ReportHeaderEnd, ReportHeaderStart } from "@/lightdash/adapter/report-header"; // SHUZI-PATCH
import { subject } from '@casl/ability';
import {
    DirectAccessResourceType,
    canMutateVerifiedContent,
    getDashboardDeleteAccess,
    ContentReviewContentType,
    ContentType,
    ResourceViewItemType,
    type Dashboard,
} from '@lightdash/common';
import {
    Badge,
    ActionIcon,
    Box,
    Button,
    Divider,
    Group,
    Indicator,
    Menu,
    Popover,
    Text,
    Tooltip,
    UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
    IconAlertTriangle,
    IconBolt,
    IconCircleCheck,
    IconCircleCheckFilled,
    IconCode,
    IconCopy,
    IconDatabase,
    IconDatabaseExport,
    IconDots,
    IconFolderPlus,
    IconFolderSymlink,
    IconHistory,
    IconInfoCircle,
    IconLink,
    IconMaximize,
    IconMessages,
    IconMinimize,
    IconPencil,
    IconClock,
    IconStar,
    IconStarFilled,
    IconPin,
    IconPinnedOff,
    IconRefreshDot,
    IconSend,
    IconTrash,
    IconUpload,
    IconUsers,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useToggle } from 'react-use';
import { AskAiAgentMenuItem } from '../../../ee/features/aiCopilot/components/AskAiAgentMenuItem/AskAiAgentMenuItem';
import {
    PendingReviewBadge,
    RequestReviewModal,
    useContentReviewEligibility,
} from '../../../ee/features/contentReview';
import {
    DashboardCommentsPanel,
    useDashboardCommentsSummary,
} from '../../../features/comments';
import DashboardAsCodeModal from '../../../features/contentAsCode/components/DashboardAsCodeModal';
import {
    DirectAccessModal,
    useCanManageDirectAccess,
    useDirectAccessAvailability,
} from '../../../features/directAccess';
import { PromotionConfirmDialog } from '../../../features/promotion/components/PromotionConfirmDialog';
import {
    usePromoteDashboardDiffMutation,
    usePromoteDashboardMutation,
} from '../../../features/promotion/hooks/usePromoteDashboard';
import { DashboardSchedulersModal } from '../../../features/scheduler';
import { getSchedulerUuidFromUrlParams } from '../../../features/scheduler/utils';
import useDashboardPerformanceWarning from '../../../hooks/dashboard/useDashboardPerformanceWarning';
import { useFavoriteMutation } from '../../../hooks/favorites/useFavoriteMutation';
import { useFavorites } from '../../../hooks/favorites/useFavorites';
import { useDashboardPinningMutation } from '../../../hooks/pinning/useDashboardPinningMutation';
import { useContentAuthoringEnabled } from '../../../hooks/useContentAuthoringEnabled';
import {
    useUnverifyDashboardMutation,
    useVerifyDashboardMutation,
} from '../../../hooks/useContentVerification';
import { useProject } from '../../../hooks/useProject';
import { useProjectUrlIdentifier } from '../../../hooks/useProjectRoute';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import useApp from '../../../providers/App/useApp';
import { type TilePreAggregateStatus } from '../../../providers/Dashboard/types';
import useTracking from '../../../providers/Tracking/useTracking';
import { EventName } from '../../../types/Events';
import AddTileButton from '../../DashboardTiles/AddTileButton';
import ContentSlugRenameModal from '../ContentSlugRenameModal/ContentSlugRenameModal';
import { FavoriteActionIcon } from '../FavoriteActionIcon';
import MantineIcon from '../MantineIcon';
import MantineModal from '../MantineModal';
import DashboardUpdateModal from '../modal/DashboardUpdateModal';
import {
    HeaderActions,
    HeaderHeading,
    HeaderMetadata,
    HeaderTitle,
} from '../Page/HeaderSlots';
import PageHeader from '../Page/PageHeader';
import { useCompactContentHeader } from '../Page/useCompactContentHeader';
import DashboardInfoOverlay from '../PageHeader/DashboardInfoOverlay';
import ShareShortLinkButton from '../ShareShortLinkButton';
import SpaceActionModal from '../SpaceActionModal';
import { ActionType } from '../SpaceActionModal/types';
import TransferItemsModal from '../TransferItemsModal/TransferItemsModal';
import { DASHBOARD_HEADER_ZINDEX } from './dashboard.constants';
import headerClasses from './DashboardHeader.module.css';
import DashboardPreAggRefreshModal from './DashboardPreAggRefreshModal';
import { DashboardRefreshButton } from './DashboardRefreshButton';
import { PreAggregateAuditDrawer } from './PreAggregateAuditIndicator';

type DashboardHeaderProps = {
    dashboard: Dashboard;
    organizationUuid?: string;
    hasDashboardChanged: boolean;
    isEditMode: boolean;
    isSaving: boolean;
    isFullScreenFeatureEnabled?: boolean;
    isFullscreen: boolean;
    oldestCacheTime?: Date;
    preAggregateStatuses?: Record<string, TilePreAggregateStatus>;
    allTilesLoaded?: boolean;
    activeTabUuid?: string;
    dashboardTabs?: Dashboard['tabs'];
    dashboardTiles?: Dashboard['tiles'];
    isMovingDashboardToSpace: boolean;
    onSwitchTab?: (tab: Dashboard['tabs'][number] | undefined) => void;
    onAddTiles: (
        tiles: Dashboard['tiles'][number][],

        tileUuidMapping?: Record<string, string>,
    ) => void;


    onNewChart?: () => void;
    onCancel: () => void;
    onSaveDashboard: () => void;
    onDelete: () => void;
    onDuplicate: () => void;
    onMoveToSpace: (spaceUuid: string) => void;
    onExport: () => void;
    onToggleFullscreen: () => void;
    setAddingTab: (value: React.SetStateAction<boolean>) => void;
    onEditClicked: () => void;
    className?: string;
};

const DashboardHeader = memo(
    ({
        dashboard,
        organizationUuid,
        hasDashboardChanged,
        isEditMode,
        isSaving,
        isMovingDashboardToSpace,
        onSwitchTab,
        isFullScreenFeatureEnabled,
        isFullscreen,
        oldestCacheTime,
        preAggregateStatuses,
        allTilesLoaded,
        activeTabUuid,
        dashboardTabs,
        dashboardTiles,
        onAddTiles,
        onNewChart,
        onCancel,
        onSaveDashboard,
        onDelete,
        onDuplicate,
        onMoveToSpace,
        onExport,
        onToggleFullscreen,
        setAddingTab,
        onEditClicked,
        className,
    }: DashboardHeaderProps) => {
const shuziBiLocale = shuziBiUseLocale();

        const authoringEnabled = useContentAuthoringEnabled();
        const compact = useCompactContentHeader();
        const performanceWarning = useDashboardPerformanceWarning(
            dashboardTiles,
            dashboardTabs,
        );
        const { search, pathname } = useLocation();
        const navigate = useNavigate();
        const projectUuid = useProjectUuid();
        const projectUrlIdentifier = useProjectUrlIdentifier();
        const dashboardUuid = dashboard.uuid;
        const dashboardIdentifier = dashboard.slug;

        const { data: project } = useProject(projectUuid);

        const { track } = useTracking();
        const [isDetailsOpen, setIsDetailsOpen] = useState(false);
        const [isRefreshOptionsOpen, setIsRefreshOptionsOpen] = useState(false);
        const [isUpdating, setIsUpdating] = useState(false);
        const [isSlugRenameModalOpen, slugRenameModalHandlers] =
            useDisclosure(false);
        const [isCreatingNewSpace, setIsCreatingNewSpace] = useState(false);
        const [isScheduledDeliveriesModalOpen, toggleScheduledDeliveriesModal] =
            useToggle(false);
        const [isTransferToSpaceModalOpen, transferToSpaceModalHandlers] =
            useDisclosure(false);
        const [isRequestReviewModalOpen, requestReviewModalHandlers] =
            useDisclosure(false);
        const contentReview = useContentReviewEligibility({
            projectUuid,
            contentType: ContentReviewContentType.DASHBOARD,
            contentUuid: dashboard.uuid,
            spaceUuid: dashboard.spaceUuid,
        });
        const [isDirectAccessModalOpen, directAccessModalHandlers] =
            useDisclosure(false);
        const directAccessAvailability = useDirectAccessAvailability();
        const canManageDashboardAccess = useCanManageDirectAccess({
            projectUuid,
            spaceUuid: dashboard.spaceUuid,
            createdByUserUuid: null,
            access: dashboard.access ?? [],
            grantRoles: [],
        });
        const [isPreAggAuditOpen, preAggAuditHandlers] = useDisclosure(false);
        const [isCommentsPanelOpen, commentsPanelHandlers] =
            useDisclosure(false);
        const {
            canViewDashboardComments,
            openThreadCount,
            unreadCount,
            markAllAsViewed,
        } = useDashboardCommentsSummary();


        const openCommentsPanel = useCallback(() => {
            track({
                name: EventName.DASHBOARD_COMMENTS_PANEL_OPENED,
                properties: {
                    dashboardUuid,
                    openThreads: openThreadCount,
                    unreadNotifications: unreadCount,
                },
            });
            markAllAsViewed();
            commentsPanelHandlers.open();
        }, [
            track,
            dashboardUuid,
            openThreadCount,
            unreadCount,
            markAllAsViewed,
            commentsPanelHandlers,
        ]);
        const [isPreAggRefreshOpen, preAggRefreshHandlers] =
            useDisclosure(false);
        const [isDashboardAsCodeModalOpen, dashboardAsCodeModalHandlers] =
            useDisclosure(false);

        const uniquePreAggregateNames = useMemo(() => {
            if (!preAggregateStatuses) return [];
            return [
                ...new Set(
                    Object.values(preAggregateStatuses)
                        .filter((s) => s.hit && s.preAggregateName !== null)
                        .map((s) => s.preAggregateName as string),
                ),
            ];
        }, [preAggregateStatuses]);
        const handleEditClick = () => {
            setIsUpdating(true);
            track({ name: EventName.UPDATE_DASHBOARD_NAME_CLICKED });
        };
        const { mutate: promoteDashboard } = usePromoteDashboardMutation();
        const {
            mutate: getPromoteDashboardDiff,
            data: promoteDashboardDiff,
            reset: resetPromoteDashboardDiff,
            isLoading: promoteDashboardDiffLoading,
        } = usePromoteDashboardDiffMutation();


        const [initialSchedulerUuid, setInitialSchedulerUuid] = useState<
            string | undefined
        >(() => getSchedulerUuidFromUrlParams(search) ?? undefined);

        const hasProcessedUrlParams = useRef(false);
        useEffect(() => {
            if (hasProcessedUrlParams.current) return;

            const schedulerUuidFromUrlParams =
                getSchedulerUuidFromUrlParams(search);

            if (!schedulerUuidFromUrlParams) {
                return;
            }

            hasProcessedUrlParams.current = true;
            toggleScheduledDeliveriesModal(true);


            const newParams = new URLSearchParams(search);
            newParams.delete('scheduler_uuid');
            void navigate(
                { pathname, search: newParams.toString() },
                { replace: true },
            );
        }, [search, pathname, navigate, toggleScheduledDeliveriesModal]);


        const wasScheduledDeliveriesModalOpen = useRef(false);
        useEffect(() => {

            if (
                wasScheduledDeliveriesModalOpen.current &&
                !isScheduledDeliveriesModalOpen
            ) {
                setInitialSchedulerUuid(undefined);
            }
            wasScheduledDeliveriesModalOpen.current =
                isScheduledDeliveriesModalOpen;
        }, [isScheduledDeliveriesModalOpen]);

        const isPinned = useMemo(() => {
            return Boolean(dashboard?.pinnedListUuid);
        }, [dashboard?.pinnedListUuid]);
        const { mutate: toggleDashboardPinning } =
            useDashboardPinningMutation();
        const onDashboardPinning = useCallback(() => {
            if (!dashboardUuid) return;
            toggleDashboardPinning({ uuid: dashboardUuid });
        }, [dashboardUuid, toggleDashboardPinning]);

        const { data: favorites } = useFavorites(projectUuid);
        const { mutate: toggleFavorite } = useFavoriteMutation(projectUuid);
        const isDashboardFavorited = useMemo(
            () =>
                favorites?.some((f) => f.data.uuid === dashboardUuid) ?? false,
            [favorites, dashboardUuid],
        );

        const { user, health } = useApp();
        const preAggregatesEnabled =
            health.data?.preAggregates.enabled ?? false;
        const userCanManageDashboard =
            !!user.data?.ability.can(
                'manage',
                subject('Dashboard', dashboard),
            ) &&
            canMutateVerifiedContent(
                user.data.ability,
                {
                    organizationUuid: dashboard.organizationUuid,
                    projectUuid: dashboard.projectUuid,
                },
                dashboard.verification,
                user.data.userUuid,
            );
        const canAuthorDashboard = authoringEnabled && userCanManageDashboard;
        const canEditDashboard =
            canAuthorDashboard && !isEditMode && !isFullscreen;
        const userCanDeleteDashboard =
            userCanManageDashboard &&
            user.data?.ability.can(
                'delete',
                subject('Dashboard', {
                    ...dashboard,
                    access: getDashboardDeleteAccess(dashboard.access ?? []),
                }),
            );
        const userCanRefreshPreAggregates =
            user.data?.ability.can(
                'create',
                subject('Job', { organizationUuid, projectUuid }),
            ) && user.data?.ability.can('manage', 'CompileProject');
        const userCanCreateDeliveries = user.data?.ability?.can(
            'create',
            subject('ScheduledDeliveries', {
                organizationUuid: user.data?.organizationUuid,
                projectUuid,
            }),
        );

        const userCanExportData = user.data?.ability.can(
            'manage',
            subject('ExportCsv', { organizationUuid, projectUuid }),
        );

        const userCanViewContentAsCode =
            project &&
            user.data?.ability.can(
                'view',
                subject('ContentAsCode', {
                    organizationUuid: project.organizationUuid,
                    projectUuid: project.projectUuid,
                }),
            );

        const userCanPinDashboard = user.data?.ability.can(
            'manage',
            subject('PinnedItems', {
                organizationUuid,
                projectUuid,
            }),
        );

        const userCanPromoteDashboard = user.data?.ability?.can(
            'promote',
            subject('Dashboard', {
                organizationUuid,
                projectUuid,
                access: dashboard.access,
            }),
        );

        const canManageContentVerification =
            user.data?.ability?.can(
                'manage',
                subject('ContentVerification', {
                    organizationUuid: user.data?.organizationUuid,
                    projectUuid,
                }),
            ) === true;

        const { mutate: verifyDashboard } = useVerifyDashboardMutation();
        const { mutate: unverifyDashboard } = useUnverifyDashboardMutation();
        const isDashboardVerified = !!dashboard?.verification;

        const handleDashboardRefreshUpdateEvent = useCallback(
            (intervalMin?: number) => {
                track({
                    name: EventName.DASHBOARD_AUTO_REFRESH_UPDATED,
                    properties: {
                        userId: user.data?.userUuid,
                        dashboardId: dashboardUuid,
                        organizationId: organizationUuid,
                        projectId: projectUuid,
                        frequency: intervalMin
                            ? `${intervalMin} minutes`
                            : 'off',
                    },
                });
            },
            [
                dashboardUuid,
                organizationUuid,
                projectUuid,
                track,
                user.data?.userUuid,
            ],
        );

        return (
            <PageHeader
                mobileLayout={!isEditMode ? 'content' : undefined}
                variant="dashboard"
                cardProps={{
                    style: { zIndex: DASHBOARD_HEADER_ZINDEX },
                    className,
                }}
            >
                <HeaderTitle gap="xs" flex={1} wrap="nowrap">
                    <ReportHeaderStart /> {/* SHUZI-PATCH */}
                    <HeaderHeading
                        order={6}



                        data-tour-scope="manage:Dashboard"
                        data-tour-step="1"
                        data-tour-route="/projects/:projectUuid/dashboards/:dashboardUuid/view"
                        data-tour-label="A dashboard arranges charts into one view"
                        data-tour-docs="explore/dashboards.mdx#intro:1"
                        data-tour-return="none"
                        data-tour-resultdocs="explore/dashboards.mdx#save-your-dashboard:2"
                    >
                        {dashboard.name}
                    </HeaderHeading>
                    {dashboard.hasUnpublishedChanges && (
                        <Tooltip
                            label={shuziBiTranslate("lightdash:ui_only_you_can_see_these_changes_a_reviewer_can_write_them_back_to_the_repo_from_content_review_6ea0adab")}
                            maw={280}
                        >
                            <Badge
                                color="yellow"
                                variant="dot"
                                size="sm"
                                style={{ cursor: 'default' }}
                            > <ShuziBiText i18nKey="lightdash:ui_unpublished_changes_8bebed62" /> </Badge>
                        </Tooltip>
                    )}
                    {!!dashboard.draftsAwaitingReview && (
                        <Tooltip
                            label={shuziBiTranslate("lightdash:ui_other_people_have_unpublished_changes_on_this_dashboard_review_them_and_write_them_back_to_the_repo_741e33b5")}
                            maw={280}
                        >
                            <Badge
                                component={Link}
                                to={`/generalSettings/projectManagement/${dashboard.projectUuid}/contentReview`}
                                color="blue"
                                variant="dot"
                                size="sm"
                                className={headerClasses.draftsBadge}
                            >
                                {dashboard.draftsAwaitingReview} <ShuziBiText i18nKey="lightdash:ui_draft_467c9694" /> {dashboard.draftsAwaitingReview === 1
                                    ? ''
                                    : 's'}{' '} <ShuziBiText i18nKey="lightdash:ui_to_review_45b12d99" /> </Badge>
                        </Tooltip>
                    )}
                    {!compact && (
                        <Popover
                            withArrow
                            offset={{
                                mainAxis: -2,
                                crossAxis: 6,
                            }}
                        >
                            <Popover.Target>
                                <ActionIcon
                                    size="md"
                                    aria-label={shuziBiTranslate("lightdash:ui_dashboard_information_b24e0091")}
                                >
                                    <MantineIcon icon={IconInfoCircle} />
                                </ActionIcon>
                            </Popover.Target>

                            <Popover.Dropdown maw={500} p={0}>
                                <DashboardInfoOverlay
                                    dashboard={dashboard}
                                    projectUuid={projectUuid}
                                />
                            </Popover.Dropdown>
                        </Popover>
                    )}

                    {contentReview.pendingRequest && (
                        <PendingReviewBadge
                            request={contentReview.pendingRequest}
                        />
                    )}

                    {isDashboardVerified && (
                        <Tooltip
                            label={
                                dashboard?.verification?.verifiedBy
                                    ? shuziBiTranslate("lightdash:template_6fb53d713c51", {v0: String(dashboard.verification.verifiedBy.firstName), v1: String(dashboard.verification.verifiedBy.lastName)})
                                    : 'Verified'
                            }
                            zIndex={10000}
                        >
                            <IconCircleCheckFilled
                                size={16}
                                style={{
                                    color: 'var(--mantine-color-green-6)',
                                }}
                            />
                        </Tooltip>
                    )}

                    {dashboardUuid && !compact && (
                        <FavoriteActionIcon
                            size="md"
                            isFavorite={isDashboardFavorited}
                            onToggle={() => {
                                toggleFavorite({
                                    contentType: ContentType.DASHBOARD,
                                    contentUuid: dashboardUuid,
                                });
                            }}
                        />
                    )}

                    {isEditMode && userCanManageDashboard && (
                        <ActionIcon
                            size="md"
                            disabled={isSaving}
                            onClick={handleEditClick}
                        >
                            <MantineIcon
                                icon={IconPencil}
                                size={14}
                                strokeWidth={2.25}
                            />
                        </ActionIcon>
                    )}

                    {isUpdating && dashboardUuid && (
                        <DashboardUpdateModal
                            uuid={dashboardUuid}
                            opened={isUpdating}
                            onClose={() => setIsUpdating(false)}
                            onConfirm={() => setIsUpdating(false)}
                        />
                    )}

                    {isDirectAccessModalOpen && projectUuid && (
                        <DirectAccessModal
                            opened={isDirectAccessModalOpen}
                            onClose={directAccessModalHandlers.close}
                            projectUuid={projectUuid}
                            resource={{
                                resourceType:
                                    DirectAccessResourceType.DASHBOARD,
                                resourceUuid: dashboard.uuid,
                                name: dashboard.name,
                            }}
                        />
                    )}
                    {isRequestReviewModalOpen && projectUuid && (
                        <RequestReviewModal
                            projectUuid={projectUuid}
                            contentType={ContentReviewContentType.DASHBOARD}
                            contentUuid={dashboard.uuid}
                            contentName={dashboard.name}
                            opened={isRequestReviewModalOpen}
                            onClose={requestReviewModalHandlers.close}
                        />
                    )}
                    {isTransferToSpaceModalOpen && projectUuid && (
                        <TransferItemsModal
                            projectUuid={projectUuid}
                            opened={isTransferToSpaceModalOpen}
                            onClose={transferToSpaceModalHandlers.close}
                            items={[
                                {
                                    data: dashboard,
                                    type: ResourceViewItemType.DASHBOARD,
                                },
                            ]}
                            isLoading={isMovingDashboardToSpace}
                            onConfirm={(spaceUuid) => {
                                if (!spaceUuid) {
                                    throw new Error(
                                        'Space UUID is required to move a dashboard',
                                    );
                                }
                                onMoveToSpace(spaceUuid);
                                transferToSpaceModalHandlers.close();
                            }}
                        />
                    )}
                </HeaderTitle>

                {compact && !isEditMode && oldestCacheTime && (
                    <HeaderMetadata>
                        <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_data_from_fb269f2f" />{' '}
                            {dayjs(oldestCacheTime).format('MMM D, h:mm A')}
                        </Text>
                    </HeaderMetadata>
                )}
                {isDetailsOpen && (
                    <MantineModal
                        opened
                        title={shuziBiTranslate("lightdash:ui_dashboard_details_98116861")}
                        onClose={() => setIsDetailsOpen(false)}
                    >
                        <DashboardInfoOverlay
                            dashboard={dashboard}
                            projectUuid={projectUuid}
                        />
                    </MantineModal>
                )}
                {userCanManageDashboard && isEditMode ? (
                    <Group gap="xs">
                        {performanceWarning.hasWarning && (
                            <Tooltip
                                label={
                                    <Box>
                                        <Text size="sm" fw={500} mb={6}> <ShuziBiText i18nKey="lightdash:ui_speed_up_this_dashboard_998c8958" /> </Text>
                                        <Text size="xs"> <ShuziBiText i18nKey="lightdash:ui_with_38a24d30" />{' '}
                                            {performanceWarning.totalChartCount}{' '} <ShuziBiText i18nKey="lightdash:ui_charts_load_times_can_be_slower_depending_on_the_user_s_machine_051cad76" />{' '}
                                            {performanceWarning.totalTabs <= 1
                                                ? shuziBiTranslate("lightdash:template_e7b4016532b1", {v0: String(performanceWarning.tabsExceedingLimit[0]?.limit ?? 10)})
                                                : shuziBiTranslate("lightdash:template_2bfded2e1fa1")}
                                        </Text>
                                    </Box>
                                }
                                withinPortal
                                position="bottom"
                                multiline
                                maw={320}
                                openDelay={200}
                                transitionProps={{
                                    transition: 'fade',
                                    duration: 150,
                                }}
                            >
                                <ActionIcon size="md" color="orange.6">
                                    <MantineIcon icon={IconAlertTriangle} />
                                </ActionIcon>
                            </Tooltip>
                        )}

                        <DashboardHistoryControls /> {/* SHUZI-PATCH */}
                        <AddTileButton
                            onAddTiles={onAddTiles}
                            disabled={isSaving}
                            setAddingTab={setAddingTab}
                            activeTabUuid={activeTabUuid}
                            dashboardTabs={dashboardTabs}
                            onNewChart={onNewChart}
                            radius="md"
                        />

                        <Tooltip
                            fz="xs"
                            position="bottom"
                            label={shuziBiTranslate("lightdash:ui_no_changes_to_save_b23de2f2")}
                            disabled={hasDashboardChanged}
                            openDelay={200}
                            transitionProps={{
                                transition: 'fade',
                                duration: 150,
                            }}
                        >
                            <Box>
                                <Button
                                    size="xs"
                                    disabled={!hasDashboardChanged}
                                    loading={isSaving}
                                    onClick={onSaveDashboard}
                                    color="green.7"






                                    data-tour-scope="manage:Dashboard"
                                    data-tour-step="2"
                                    data-tour-route="/projects/:projectUuid/dashboards/:dashboardUuid/edit"
                                    data-tour-label="Click Save changes"
                                    data-tour-title="Create a dashboard"
                                    data-tour-interactive="true"
                                    data-tour-via='[data-tour-nav="new"] >> [data-tour-nav="new-dashboard"] >> [data-tour-anchor="dashboard-name"] >> [data-tour-anchor="dashboard-create-next"] >> [data-tour-anchor="space-option"][data-tour-value="Shared"] >> [data-tour-anchor="dashboard-create-submit"] >> [data-tour-anchor="add-tile"] >> [data-tour-anchor="add-saved-chart"] >> [data-tour-anchor="chart-picker"] >> [data-tour-anchor="chart-option"][data-tour-value="Orders over time"] >> [data-tour-anchor="add-charts-submit"]'
                                    data-tour-docs="explore/dashboards.mdx#save-your-dashboard:1"
                                > <ShuziBiText i18nKey="lightdash:ui_save_changes_08f3334a" /> </Button>
                            </Box>
                        </Tooltip>
                        <Button
                            variant="default"
                            size="xs"
                            disabled={isSaving}
                            onClick={onCancel}
                        > <ShuziBiText i18nKey="lightdash:native_filters_actions_cancel" /> </Button>
                    </Group>
                ) : (
                    <HeaderActions gap="sm">
                        <ReportHeaderEnd /> {/* SHUZI-PATCH */}
                        {canEditDashboard && !compact && (
                            <Tooltip
                                label={shuziBiTranslate("lightdash:ui_edit_dashboard_d42bcffd")}
                                position="bottom"
                                openDelay={200}
                                transitionProps={{
                                    transition: 'fade',
                                    duration: 150,
                                }}
                            >
                                <ActionIcon
                                    aria-label={shuziBiTranslate("lightdash:ui_edit_dashboard_d42bcffd")}
                                    onClick={onEditClicked}
                                    bg="foreground"
                                    c="background"
                                    size="md"
                                >
                                    <MantineIcon
                                        icon={IconPencil}
                                        color="background"
                                        size="md"
                                    />
                                </ActionIcon>
                            </Tooltip>
                        )}
                        {(userCanExportData ||
                            (!isEditMode &&
                                document.fullscreenEnabled &&
                                isFullScreenFeatureEnabled) ||
                            !isFullscreen) && (
                            <Divider orientation="vertical" visibleFrom="sm" />
                        )}
                        {!compact && (
                            <>
                                {' '}
                                {oldestCacheTime && (
                                    <Tooltip
                                        label={shuziBiTranslate("lightdash:template_10c19b80ca5a", {v0: String(dayjs(
                                            oldestCacheTime,
                                        ).format('MMM D, YYYY h:mm A'))})}
                                        position="bottom"
                                        openDelay={200}
                                        transitionProps={{
                                            transition: 'fade',
                                            duration: 150,
                                        }}
                                    >
                                        <UnstyledButton
                                            mr={compact ? 'auto' : undefined}
                                        >
                                            <Group gap={6}>
                                                <MantineIcon
                                                    icon={IconDatabase}
                                                    size="sm"
                                                    color="dimmed"
                                                />

                                                <Text fz="xs" c="dimmed">
                                                    {dayjs(
                                                        oldestCacheTime,
                                                    ).format('MMM D, h:mm A')}
                                                </Text>
                                            </Group>
                                        </UnstyledButton>
                                    </Tooltip>
                                )}
                            </>
                        )}
                        {userCanExportData && (
                            <DashboardRefreshButton
                                compact={compact}
                                settingsOpened={isRefreshOptionsOpen}
                                onSettingsClose={() =>
                                    setIsRefreshOptionsOpen(false)
                                }
                                onIntervalChange={
                                    handleDashboardRefreshUpdateEvent
                                }
                            />
                        )}
                        {!isEditMode &&
                            (!compact || isFullscreen) &&
                            document.fullscreenEnabled &&
                            isFullScreenFeatureEnabled && (
                                <Tooltip
                                    label={
                                        isFullscreen
                                            ? 'Exit Fullscreen Mode'
                                            : 'Enter Fullscreen Mode'
                                    }
                                    position="bottom"
                                    openDelay={200}
                                    transitionProps={{
                                        transition: 'fade',
                                        duration: 150,
                                    }}
                                >
                                    <ActionIcon
                                        variant="default"
                                        size="md"
                                        aria-label={
                                            isFullscreen
                                                ? shuziBiTranslate("lightdash:ui_exit_fullscreen_1c3e2fd3")
                                                : shuziBiTranslate("lightdash:ui_enter_fullscreen_7a3259db")
                                        }
                                        onClick={onToggleFullscreen}
                                    >
                                        <MantineIcon
                                            icon={
                                                isFullscreen
                                                    ? IconMinimize
                                                    : IconMaximize
                                            }
                                            size="md"
                                        />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                        {canViewDashboardComments &&
                            !isFullscreen &&
                            openThreadCount > 0 &&
                            !compact && (
                                <Tooltip
                                    label={shuziBiTranslate("lightdash:native_comments_title")}
                                    position="bottom"
                                    openDelay={200}
                                    transitionProps={{
                                        transition: 'fade',
                                        duration: 150,
                                    }}
                                >
                                    <Indicator
                                        inline
                                        color="red"
                                        size={7}
                                        offset={3}
                                        disabled={unreadCount === 0}
                                    >
                                        <Button
                                            variant="default"
                                            size="xs"
                                            h={28}
                                            px={8}
                                            aria-label={shuziBiTranslate("lightdash:ui_dashboard_comments_68ac9ab9")}
                                            data-testid="dashboard-comments-button"
                                            onClick={openCommentsPanel}
                                            leftSection={
                                                <MantineIcon
                                                    icon={IconMessages}
                                                />
                                            }
                                        >
                                            {openThreadCount}
                                        </Button>
                                    </Indicator>
                                </Tooltip>
                            )}
                        {userCanExportData && !isFullscreen && (
                            <ShareShortLinkButton withLabel={compact} />
                        )}
                        {!isFullscreen && (
                            <Menu
                                data-testid="dashboard-header-menu"
                                returnFocus={!isDirectAccessModalOpen}
                                position="bottom"
                                withArrow
                                disabled={
                                    !compact &&
                                    !userCanManageDashboard &&
                                    !userCanExportData &&
                                    !userCanViewContentAsCode &&
                                    !canViewDashboardComments &&
                                    !(
                                        compact &&
                                        document.fullscreenEnabled &&
                                        isFullScreenFeatureEnabled
                                    )
                                }
                            >
                                <Box
                                    className={headerClasses.menuTargetWrapper}
                                >
                                    {preAggregatesEnabled && !compact && (
                                        <Box
                                            className={
                                                headerClasses.zapIndicator
                                            }
                                            data-settled={
                                                allTilesLoaded || undefined
                                            }
                                        >
                                            <MantineIcon
                                                icon={IconBolt}
                                                size={9}
                                            />
                                        </Box>
                                    )}
                                    <Menu.Target>
                                        {compact ? (
                                            <Button
                                                variant="subtle"
                                                aria-label={shuziBiTranslate("lightdash:ui_dashboard_actions_ef7f9204")}
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconDots}
                                                    />
                                                }
                                            > <ShuziBiText i18nKey="lightdash:ui_more_2b605d42" /> </Button>
                                        ) : (
                                            <ActionIcon
                                                variant="default"
                                                size="md"
                                                aria-label={shuziBiTranslate("lightdash:ui_dashboard_actions_ef7f9204")}
                                            >
                                                <MantineIcon icon={IconDots} />
                                            </ActionIcon>
                                        )}
                                    </Menu.Target>
                                </Box>

                                <Menu.Dropdown
                                    mah="calc(100dvh - 24px)"
                                    style={{ overflowY: 'auto' }}
                                >
                                    {compact && (
                                        <>
                                            {canEditDashboard && (
                                                <Menu.Item
                                                    leftSection={
                                                        <MantineIcon
                                                            icon={IconPencil}
                                                        />
                                                    }
                                                    onClick={onEditClicked}
                                                > <ShuziBiText i18nKey="lightdash:ui_edit_dashboard_d42bcffd" /> </Menu.Item>
                                            )}
                                            <Menu.Item
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconInfoCircle}
                                                    />
                                                }
                                                onClick={() =>
                                                    setIsDetailsOpen(true)
                                                }
                                            > <ShuziBiText i18nKey="lightdash:ui_details_bd9b3216" /> </Menu.Item>
                                            {userCanExportData && (
                                                <Menu.Item
                                                    leftSection={
                                                        <MantineIcon
                                                            icon={IconClock}
                                                        />
                                                    }
                                                    onClick={() =>
                                                        setIsRefreshOptionsOpen(
                                                            true,
                                                        )
                                                    }
                                                > <ShuziBiText i18nKey="lightdash:ui_auto_refresh_bc80a0d4" /> </Menu.Item>
                                            )}
                                        </>
                                    )}
                                    {compact && dashboardUuid && (
                                        <Menu.Item
                                            leftSection={
                                                <MantineIcon
                                                    icon={
                                                        isDashboardFavorited
                                                            ? IconStarFilled
                                                            : IconStar
                                                    }
                                                />
                                            }
                                            onClick={() =>
                                                toggleFavorite({
                                                    contentType:
                                                        ContentType.DASHBOARD,
                                                    contentUuid: dashboardUuid,
                                                })
                                            }
                                        >
                                            {isDashboardFavorited
                                                ? 'Remove from favorites'
                                                : 'Add to favorites'}
                                        </Menu.Item>
                                    )}
                                    {compact &&
                                        document.fullscreenEnabled &&
                                        isFullScreenFeatureEnabled && (
                                            <Menu.Item
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconMaximize}
                                                    />
                                                }
                                                onClick={onToggleFullscreen}
                                            > <ShuziBiText i18nKey="lightdash:ui_enter_fullscreen_7a3259db" /> </Menu.Item>
                                        )}
                                    <AskAiAgentMenuItem
                                        projectUuid={projectUuid}
                                        dashboardUuid={dashboard.uuid}
                                        clickedFrom="dashboard_header"
                                    />
                                    {canViewDashboardComments &&
                                        (openThreadCount === 0 || compact) && (
                                            <Menu.Item
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconMessages}
                                                    />
                                                }
                                                data-testid="dashboard-comments-menu-item"
                                                onClick={openCommentsPanel}
                                            > <ShuziBiText i18nKey="lightdash:native_comments_title" /> </Menu.Item>
                                        )}

                                    {!!userCanManageDashboard && (
                                        <>
                                            {preAggregatesEnabled &&
                                                preAggregateStatuses &&
                                                Object.keys(
                                                    preAggregateStatuses,
                                                ).length > 0 && (
                                                    <>
                                                        <Menu.Item
                                                            leftSection={
                                                                <MantineIcon
                                                                    icon={
                                                                        IconBolt
                                                                    }
                                                                />
                                                            }
                                                            onClick={
                                                                preAggAuditHandlers.open
                                                            }
                                                        > <ShuziBiText i18nKey="lightdash:ui_pre_aggregation_audit_b2d93c03" /> </Menu.Item>
                                                        {userCanRefreshPreAggregates &&
                                                            uniquePreAggregateNames.length >
                                                                0 && (
                                                                <Menu.Item
                                                                    leftSection={
                                                                        <MantineIcon
                                                                            icon={
                                                                                IconRefreshDot
                                                                            }
                                                                        />
                                                                    }
                                                                    onClick={
                                                                        preAggRefreshHandlers.open
                                                                    }
                                                                > <ShuziBiText i18nKey="lightdash:ui_rebuild_pre_aggregates_2ccbd670" /> </Menu.Item>
                                                            )}
                                                        <Menu.Divider />
                                                    </>
                                                )}
                                            {canAuthorDashboard && (
                                                <>
                                                    <Menu.Item
                                                        leftSection={
                                                            <MantineIcon
                                                                icon={
                                                                    IconPencil
                                                                }
                                                            />
                                                        }
                                                        onClick={
                                                            handleEditClick
                                                        }
                                                    > <ShuziBiText i18nKey="lightdash:ui_edit_details_a599e8f4" /> </Menu.Item>

                                                    <Menu.Item
                                                        leftSection={
                                                            <MantineIcon
                                                                icon={IconCopy}
                                                            />
                                                        }
                                                        onClick={onDuplicate}
                                                    > <ShuziBiText i18nKey="lightdash:ui_duplicate_90b603b8" /> </Menu.Item>
                                                </>
                                            )}

                                            <Menu.Item
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconFolderSymlink}
                                                    />
                                                }
                                                onClick={
                                                    transferToSpaceModalHandlers.open
                                                }
                                            > <ShuziBiText i18nKey="lightdash:ui_move_dashboard_114f07ee" /> </Menu.Item>

                                            {contentReview.canRequest && (
                                                <Menu.Item
                                                    leftSection={
                                                        <MantineIcon
                                                            icon={IconSend}
                                                        />
                                                    }
                                                    onClick={
                                                        requestReviewModalHandlers.open
                                                    }
                                                > <ShuziBiText i18nKey="lightdash:ui_request_review_e55e9a27" /> </Menu.Item>
                                            )}

                                            {directAccessAvailability.isAvailable &&
                                                canManageDashboardAccess && (
                                                    <Menu.Item
                                                        leftSection={
                                                            <MantineIcon
                                                                icon={IconUsers}
                                                            />
                                                        }
                                                        onClick={
                                                            directAccessModalHandlers.open
                                                        }
                                                    > <ShuziBiText i18nKey="lightdash:ui_share_2ec7b25e" /> </Menu.Item>
                                                )}
                                        </>
                                    )}

                                    {userCanPinDashboard && (
                                        <Menu.Item
                                            component="button"
                                            role="menuitem"
                                            leftSection={
                                                isPinned ? (
                                                    <MantineIcon
                                                        icon={IconPinnedOff}
                                                    />
                                                ) : (
                                                    <MantineIcon
                                                        icon={IconPin}
                                                    />
                                                )
                                            }
                                            onClick={onDashboardPinning}
                                        >
                                            {isPinned
                                                ? 'Unpin from homepage'
                                                : 'Pin to homepage'}
                                        </Menu.Item>
                                    )}

                                    {!!userCanCreateDeliveries && (
                                        <Menu.Item
                                            leftSection={
                                                <MantineIcon icon={IconSend} />
                                            }
                                            onClick={() => {
                                                toggleScheduledDeliveriesModal(
                                                    true,
                                                );
                                            }}
                                        > <ShuziBiText i18nKey="lightdash:ui_scheduled_deliveries_8653fbef" /> </Menu.Item>
                                    )}

                                    {authoringEnabled &&
                                        userCanPromoteDashboard &&
                                        dashboardUuid && (
                                            <Tooltip
                                                label={shuziBiTranslate("lightdash:ui_you_must_enable_first_an_upstream_project_in_settings_data_ops_195a8ec2")}
                                                disabled={
                                                    project?.upstreamProjectUuid !==
                                                    undefined
                                                }
                                            >
                                                <div>
                                                    <Menu.Item
                                                        disabled={
                                                            project?.upstreamProjectUuid ===
                                                            undefined
                                                        }
                                                        leftSection={
                                                            <MantineIcon
                                                                icon={
                                                                    IconDatabaseExport
                                                                }
                                                            />
                                                        }
                                                        onClick={() =>
                                                            getPromoteDashboardDiff(
                                                                dashboard.uuid,
                                                            )
                                                        }
                                                    > <ShuziBiText i18nKey="lightdash:ui_promote_dashboard_2c23855e" /> </Menu.Item>
                                                </div>
                                            </Tooltip>
                                        )}

                                    {userCanManageDashboard &&
                                        dashboardUuid && (
                                            <Menu.Item
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconHistory}
                                                    />
                                                }
                                                onClick={() =>
                                                    navigate(
                                                        `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}/history`,
                                                    )
                                                }
                                            > <ShuziBiText i18nKey="lightdash:ui_version_history_26c628bd" /> </Menu.Item>
                                        )}

                                    {canManageContentVerification &&
                                        dashboardUuid && (
                                            <Menu.Item
                                                leftSection={
                                                    isDashboardVerified ? (
                                                        <IconCircleCheckFilled
                                                            size={16}
                                                            style={{
                                                                color: 'var(--mantine-color-green-6)',
                                                            }}
                                                        />
                                                    ) : (
                                                        <MantineIcon
                                                            icon={
                                                                IconCircleCheck
                                                            }
                                                        />
                                                    )
                                                }
                                                onClick={() => {
                                                    if (isDashboardVerified) {
                                                        unverifyDashboard(
                                                            dashboardUuid,
                                                        );
                                                    } else {
                                                        verifyDashboard(
                                                            dashboardUuid,
                                                        );
                                                    }
                                                }}
                                            >
                                                {isDashboardVerified
                                                    ? 'Remove verification'
                                                    : 'Verify dashboard'}
                                            </Menu.Item>
                                        )}

                                    {(userCanExportData ||
                                        userCanManageDashboard) && (
                                        <Menu.Item
                                            leftSection={
                                                <MantineIcon
                                                    icon={IconUpload}
                                                />
                                            }
                                            onClick={onExport}
                                        > <ShuziBiText i18nKey="lightdash:ui_export_dashboard_c1ef1c20" /> </Menu.Item>
                                    )}

                                    {(userCanViewContentAsCode ||
                                        canAuthorDashboard) && (
                                        <>
                                            <Menu.Divider />
                                            <Menu.Label> <ShuziBiText i18nKey="lightdash:ui_content_as_code_883643d1" /> </Menu.Label>
                                            {userCanViewContentAsCode && (
                                                <Menu.Item
                                                    leftSection={
                                                        <MantineIcon
                                                            icon={IconCode}
                                                        />
                                                    }
                                                    onClick={
                                                        dashboardAsCodeModalHandlers.open
                                                    }
                                                > <ShuziBiText i18nKey="lightdash:ui_view_as_code_ee976afe" /> </Menu.Item>
                                            )}
                                            {canAuthorDashboard && (
                                                <Menu.Item
                                                    leftSection={
                                                        <MantineIcon
                                                            icon={IconLink}
                                                        />
                                                    }
                                                    disabled={
                                                        hasDashboardChanged
                                                    }
                                                    onClick={
                                                        slugRenameModalHandlers.open
                                                    }
                                                > <ShuziBiText i18nKey="lightdash:ui_change_url_slug_c409554c" /> </Menu.Item>
                                            )}
                                        </>
                                    )}

                                    {userCanDeleteDashboard && (
                                        <>
                                            <Menu.Divider />
                                            <Menu.Item
                                                leftSection={
                                                    <MantineIcon
                                                        icon={IconTrash}
                                                        color="red"
                                                    />
                                                }
                                                onClick={onDelete}
                                                color="red"
                                            > <ShuziBiText i18nKey="lightdash:ui_delete_3dbe79b1" /> </Menu.Item>
                                        </>
                                    )}
                                </Menu.Dropdown>
                            </Menu>
                        )}
                        {isSlugRenameModalOpen && projectUuid && (
                            <ContentSlugRenameModal
                                opened={isSlugRenameModalOpen}
                                onClose={slugRenameModalHandlers.close}
                                resourceType={ContentType.DASHBOARD}
                                projectUuid={projectUuid}
                                projectUrlIdentifier={projectUrlIdentifier}
                                currentSlug={dashboard.slug}
                                onRenamed={(slug) => {
                                    slugRenameModalHandlers.close();
                                    void navigate(
                                        `/projects/${projectUrlIdentifier}/dashboards/${slug}${isEditMode ? '/edit' : ''}${search}`,
                                        { replace: true },
                                    );
                                }}
                            />
                        )}
                        {isCreatingNewSpace && projectUuid && (
                            <SpaceActionModal
                                projectUuid={projectUuid}
                                actionType={ActionType.CREATE}
                                title={shuziBiTranslate("lightdash:ui_create_new_space_1ac72a83")}
                                confirmButtonLabel="Create"
                                icon={IconFolderPlus}
                                onClose={() => setIsCreatingNewSpace(false)}
                                parentSpaceUuid={null}
                                onSubmitForm={(space) => {
                                    if (space) onMoveToSpace(space.uuid);
                                }}
                            />
                        )}
                        {isScheduledDeliveriesModalOpen && dashboardUuid && (
                            <DashboardSchedulersModal
                                dashboardUuid={dashboardUuid}
                                name={dashboard.name}
                                isOpen={isScheduledDeliveriesModalOpen}
                                onClose={() =>
                                    toggleScheduledDeliveriesModal(false)
                                }
                                initialSchedulerUuid={initialSchedulerUuid}
                            />
                        )}
                        {projectUuid && (
                            <DashboardAsCodeModal
                                opened={isDashboardAsCodeModalOpen}
                                onClose={dashboardAsCodeModalHandlers.close}
                                projectUuid={projectUuid}
                                dashboardUuid={dashboard.uuid}
                                hasUnsavedChanges={
                                    hasDashboardChanged && isEditMode
                                }
                            />
                        )}
                        {(promoteDashboardDiff ||
                            promoteDashboardDiffLoading) &&
                            dashboardUuid && (
                                <PromotionConfirmDialog
                                    type="dashboard"
                                    resourceName={dashboard.name}
                                    promotionChanges={promoteDashboardDiff}
                                    onClose={() => {
                                        resetPromoteDashboardDiff();
                                    }}
                                    onConfirm={() => {
                                        promoteDashboard(dashboard.uuid);
                                    }}
                                />
                            )}
                    </HeaderActions>
                )}
                {canViewDashboardComments && (
                    <DashboardCommentsPanel
                        opened={isCommentsPanelOpen}
                        onClose={commentsPanelHandlers.close}
                        activeTabUuid={activeTabUuid}
                        dashboardTabs={dashboardTabs ?? []}
                        onSwitchTab={(tab) => onSwitchTab?.(tab)}
                    />
                )}
                {preAggregatesEnabled && preAggregateStatuses && (
                    <PreAggregateAuditDrawer
                        opened={isPreAggAuditOpen}
                        onClose={preAggAuditHandlers.close}
                        statuses={preAggregateStatuses}
                        activeTabUuid={activeTabUuid}
                        dashboardTabs={dashboardTabs ?? []}
                        onSwitchTab={(tab) => onSwitchTab?.(tab)}
                    />
                )}
                {preAggregatesEnabled &&
                    projectUuid &&
                    uniquePreAggregateNames.length > 0 && (
                        <DashboardPreAggRefreshModal
                            opened={isPreAggRefreshOpen}
                            onClose={preAggRefreshHandlers.close}
                            projectUuid={projectUuid}
                            preAggregateNames={uniquePreAggregateNames}
                        />
                    )}
            </PageHeader>
        );
    },
);

export default DashboardHeader;
