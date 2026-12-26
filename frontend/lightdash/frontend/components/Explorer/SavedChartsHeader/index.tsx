// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { useReportUnsaved, useSettledUnsaved } from "@/lightdash/adapter/unsaved"; // SHUZI-PATCH
import { ReportHeaderEnd, ReportHeaderStart } from "@/lightdash/adapter/report-header"; // SHUZI-PATCH
import { ContentReviewContentType, ContentType } from '@lightdash/common';
import { ActionIcon, Badge, Button, Menu, Text, Tooltip } from '@mantine/core';
import {
    IconAlertCircle,
    IconArrowBack,
    IconCircleCheckFilled,
    IconMaximize,
    IconMinimize,
    IconPencil,
    IconInfoCircle,
    IconStar,
    IconStarFilled,
} from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import { Link, useBlocker, useLocation, useNavigate } from 'react-router';
import {
    PendingReviewBadge,
    useContentReviewEligibility,
} from '../../../ee/features/contentReview';
import DismissedDraftAlert from '../../../features/contentAsCode/components/DismissedDraftAlert';
import DraftOverlayFailureAlert from '../../../features/contentAsCode/components/DraftOverlayFailureAlert';
import DraftStaleAlert from '../../../features/contentAsCode/components/DraftStaleAlert';
import {
    useDraftStaleness,
    useRebaseDraftMutation,
    useReopenDraftMutation,
} from '../../../features/contentAsCode/hooks/useContentDrafts';
import {
    explorerActions,
    selectHasUnsavedChanges,
    selectIsChartTypeAuthoring,
    selectIsEditMode,
    selectIsValidQuery,
    selectSavedChart,
    selectUnsavedChartVersion, // SHUZI-PATCH
    selectUnsavedColorPaletteUuid, // SHUZI-PATCH
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { useSchedulerDeepLink } from '../../../features/scheduler/hooks/useSchedulerDeepLink';
import { isLeavingTrainingCopy } from '../../../features/scopeTours/trainingCopy';
import { useChartViewStats } from '../../../hooks/chart/useChartViewStats';
import useDashboardStorage from '../../../hooks/dashboard/useDashboardStorage';
import { useFavoriteMutation } from '../../../hooks/favorites/useFavoriteMutation';
import { useFavorites } from '../../../hooks/favorites/useFavorites';
import { useChartPermissions } from '../../../hooks/useChartPermissions';
import { useContentAuthoringEnabled } from '../../../hooks/useContentAuthoringEnabled';
import { useProjectUrlIdentifier } from '../../../hooks/useProjectRoute';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useUpdateMutation } from '../../../hooks/useSavedQuery';
import useSearchParams from '../../../hooks/useSearchParams';
import { getVerificationSavePrompt } from '../../../hooks/useVerificationSavePrompt';
import useApp from '../../../providers/App/useApp';
import {
    defaultQueryExecution,
    defaultState,
} from '../../../providers/Explorer/defaultState';
import { ExplorerSection } from '../../../providers/Explorer/types';
import useNativeFullscreenToggle from '../../../providers/Fullscreen/useNativeFullscreenToggle';
import { TrackSection } from '../../../providers/Tracking/TrackingProvider';
import { SectionName } from '../../../types/Events';
import { FavoriteActionIcon } from '../../common/FavoriteActionIcon';
import MantineIcon from '../../common/MantineIcon';
import MantineModal from '../../common/MantineModal';
import ChartUpdateModal from '../../common/modal/ChartUpdateModal';
import {
    HeaderActions,
    HeaderBreadcrumbs,
    HeaderHeading,
    HeaderMain,
    HeaderMetadata,
    HeaderTitle,
} from '../../common/Page/HeaderSlots';
import PageHeader from '../../common/Page/PageHeader';
import { useCompactContentHeader } from '../../common/Page/useCompactContentHeader';
import { UpdatedInfo } from '../../common/PageHeader/UpdatedInfo';
import {
    ResourceInfoPopup,
    ResourceInfoPopupContent,
} from '../../common/ResourceInfoPopup/ResourceInfoPopup';
import ShareShortLinkButton from '../../common/ShareShortLinkButton';
import ExploreFromHereButton from '../../ExploreFromHereButton';
import ChartActionsMenu from './ChartActionsMenu';
import ChartEditActions from './ChartEditActions';
import { TitleBreadCrumbs } from './TitleBreadcrumbs';
import { useVerifiedChartSavePending } from './useVerifiedChartSavePending';

const isChartPath = (
    pathname: string,
    projectUuid: string | undefined,
    chartIdentifier: string | undefined,
) => {
    if (!projectUuid || !chartIdentifier) return false;

    const chartPath = `/projects/${projectUuid}/saved/${chartIdentifier}`;
    return pathname.endsWith(chartPath) || pathname.includes(`${chartPath}/`);
};

type SavedChartNavigationBlockerArgs = {
    currentPathname: string;
    nextPathname: string;
    hasUnsavedChanges: boolean;
    isEditMode: boolean;
    isSaveModalOpen: boolean;
    isLeavingTrainingCopyRoute: boolean;
    projectUrlIdentifier: string | undefined;
    savedChartSlug: string | undefined;
    savedChartUuid: string | undefined;
    dashboardUuid: string | null;
    dashboardIdentifier: string | null | undefined;
};

// eslint-disable-next-line react/only-export-components
export const shouldBlockSavedChartNavigation = ({
    currentPathname,
    nextPathname,
    hasUnsavedChanges,
    isEditMode,
    isSaveModalOpen,
    isLeavingTrainingCopyRoute,
    projectUrlIdentifier,
    savedChartSlug,
    savedChartUuid,
    dashboardUuid,
    dashboardIdentifier,
}: SavedChartNavigationBlockerArgs): boolean => {
    if (currentPathname === nextPathname) return false;

    return (
        hasUnsavedChanges &&
        isEditMode &&
        !isSaveModalOpen &&
        !isLeavingTrainingCopyRoute &&
        !isChartPath(nextPathname, projectUrlIdentifier, savedChartSlug) &&
        !isChartPath(nextPathname, projectUrlIdentifier, savedChartUuid) &&
        !nextPathname.includes(
            `/projects/${projectUrlIdentifier}/dashboards/${dashboardUuid}`,
        ) &&
        !nextPathname.includes(
            `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}`,
        )
    );
};

const verifiedTourProps = {
    'data-tour-scope': 'manage:ContentVerification',
    'data-tour-step': '1',
    'data-tour-route': '/projects/:projectUuid/saved/:savedQueryUuid',
    'data-tour-label': 'The green check marks trusted content',
    'data-tour-docs': 'explore/verified-content.mdx#who-can-verify-content:1',
    'data-tour-return': 'none',
    'data-tour-resultdocs': 'explore/verified-content.mdx#intro:p2:1-2',
};

const SavedChartsHeader: FC = () => {
const shuziBiLocale = shuziBiUseLocale();

const authoringEnabled = useContentAuthoringEnabled();
    const [isDetailsOpen, setIsDetailsOpen] = useState(false);
    const compact = useCompactContentHeader();
    const { search } = useLocation();
    const projectUuid = useProjectUuid();
    const projectUrlIdentifier = useProjectUrlIdentifier();
    const dashboardUuid = useSearchParams('fromDashboard');
    const isFromDashboard = !!dashboardUuid;

    const navigate = useNavigate();
    const dispatch = useExplorerDispatch();

    const isEditMode = useExplorerSelector(selectIsEditMode);

    const isChartTypeAuthoring = useExplorerSelector(
        selectIsChartTypeAuthoring,
    );

    const savedChart = useExplorerSelector(selectSavedChart);
    const editChart = () =>
        void navigate({
            pathname: `/projects/${projectUrlIdentifier}/saved/${savedChart?.slug}/edit`,
        });
    const { mutate: reopenDraft, isLoading: isReopeningDraft } =
        useReopenDraftMutation(projectUuid);
    const { mutate: rebaseDraft, isLoading: isRebasingDraft } =
        useRebaseDraftMutation(projectUuid);
    const { data: draftStalenessDetails } = useDraftStaleness(
        projectUuid,
        savedChart?.draftStaleness?.draftUuid,
    );
    const dashboardIdentifier = savedChart?.dashboardSlug ?? dashboardUuid;

    const hasUnsavedChanges = useExplorerSelector(selectHasUnsavedChanges);
    // SHUZI-PATCH


    const unsavedVersion = useExplorerSelector(selectUnsavedChartVersion);
    const unsavedPalette = useExplorerSelector(selectUnsavedColorPaletteUuid);
    const hasRealChanges = useSettledUnsaved(
        hasUnsavedChanges && isEditMode,
        { unsavedVersion, unsavedPalette },
        isEditMode,
    );
    const isVerifiedChartSavePending = useVerifiedChartSavePending(
        savedChart?.uuid,
        hasUnsavedChanges,
    );

    const isValidQuery = useExplorerSelector(selectIsValidQuery);

    const { data: favorites } = useFavorites(projectUuid);
    const { mutate: toggleFavorite } = useFavoriteMutation(projectUuid);
    const isChartFavorited = useMemo(
        () => favorites?.some((f) => f.data.uuid === savedChart?.uuid) ?? false,
        [favorites, savedChart?.uuid],
    );

    const {
        enabled: isFullscreenEnabled,
        isFullscreen,
        handleToggleFullscreen,
    } = useNativeFullscreenToggle();

    const { clearDashboardStorage } = useDashboardStorage();
    const [isRenamingChart, setIsRenamingChart] = useState(false);
    const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
    const contentReview = useContentReviewEligibility({
        projectUuid,
        contentType: ContentReviewContentType.CHART,
        contentUuid: savedChart?.uuid,
        spaceUuid: savedChart?.spaceUuid,
    });
    const { user } = useApp();
    const updateSavedChart = useUpdateMutation(
        dashboardUuid ? dashboardUuid : undefined,
        savedChart?.uuid,
    );
    const chartViewStats = useChartViewStats(savedChart?.uuid);

    const schedulerDeepLink = useSchedulerDeepLink();

    useEffect(() => {
        const checkReload = (event: BeforeUnloadEvent) => {
            if (hasRealChanges) { // SHUZI-PATCH
                const message =
                    'You have unsaved changes to your dashboard! Are you sure you want to leave without saving?';
                event.returnValue = message;
                return message;
            }
        };
        window.addEventListener('beforeunload', checkReload);
        return () => window.removeEventListener('beforeunload', checkReload);
    }, [hasRealChanges]); // SHUZI-PATCH
    useReportUnsaved(hasRealChanges); // SHUZI-PATCH


    const blocker = useBlocker(({ currentLocation, nextLocation }) =>
        shouldBlockSavedChartNavigation({
            currentPathname: currentLocation.pathname,
            nextPathname: nextLocation.pathname,
            hasUnsavedChanges: hasRealChanges, // SHUZI-PATCH
            isEditMode,
            isSaveModalOpen,
            isLeavingTrainingCopyRoute: isLeavingTrainingCopy(nextLocation),
            projectUrlIdentifier,
            savedChartSlug: savedChart?.slug,
            savedChartUuid: savedChart?.uuid,
            dashboardUuid,
            dashboardIdentifier,
        }),
    );

    const {
        canManageChart: userCanManageChart,
        canViewContentAsCode: userCanViewContentAsCode,
        canManageExplore: userCanManageExplore,
        canCreateDeliveriesAndAlerts: userCanCreateDeliveriesAndAlerts,
        canManageContentVerification,
    } = useChartPermissions(savedChart);


    const showChartActions =
        !isFullscreen &&
        (userCanManageChart ||
            userCanCreateDeliveriesAndAlerts ||
            userCanManageExplore ||
            userCanViewContentAsCode);

    const canEditChart =
        showChartActions &&
        !isEditMode &&
        authoringEnabled &&
        userCanManageChart;
    const canExploreFromHere =
        showChartActions &&
        !isEditMode &&
        authoringEnabled &&
        userCanManageExplore;

    const showFullscreenToggle =
        !isEditMode && isFullscreenEnabled && document.fullscreenEnabled;

    const isChartVerified =
        savedChart?.verification !== null &&
        savedChart?.verification !== undefined;

    const verificationSavePrompt = getVerificationSavePrompt({
        verification: savedChart?.verification,
        canManageContentVerification,
        userUuid: user.data?.userUuid,
    });

    const handleGoBackClick = () => {
        void navigate({
            pathname: `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}`,
        });
    };

    const handleCancelClick = useCallback(() => {

        if (savedChart) {
            const resetState = {
                savedChart,
                isEditMode,
                parameterReferences: Object.keys(savedChart.parameters ?? {}),
                parameterDefinitions: {},
                cachedChartConfigs: {},
                expandedSections: [ExplorerSection.VISUALIZATION],
                unsavedChartVersion: {
                    tableName: savedChart.tableName,
                    chartConfig: savedChart.chartConfig,
                    metricQuery: savedChart.metricQuery,
                    tableConfig: savedChart.tableConfig,
                    pivotConfig: savedChart.pivotConfig,
                    parameters: savedChart.parameters,
                },
                unsavedColorPaletteUuid: savedChart.colorPaletteUuid,
                modals: defaultState.modals,
                queryExecution: defaultQueryExecution,
                preAggregate: defaultState.preAggregate,
                chartSidebarStep: defaultState.chartSidebarStep,
                chartTypeAuthoring: null,
            };
            dispatch(explorerActions.reset(resetState));
        }

        if (!isFromDashboard)
            void navigate({
                pathname: `/projects/${projectUrlIdentifier}/saved/${savedChart?.slug}/view`,
            });
    }, [
        dispatch,
        isEditMode,
        savedChart,
        isFromDashboard,
        navigate,
        projectUrlIdentifier,
    ]);

    return (
        <TrackSection name={SectionName.EXPLORER_TOP_BUTTONS}>
            {blocker.state === 'blocked' && (
                <MantineModal
                    opened
                    onClose={() => {
                        blocker.reset();
                    }}
                    role="alertdialog"
                    title={shuziBiTranslate("lightdash:ui_unsaved_changes_fdae31e3")}
                    icon={IconAlertCircle}
                    cancelLabel="Stay"
                    actions={
                        <Button
                            color="red"
                            onClick={() => {
                                blocker.proceed();
                            }}
                        > <ShuziBiText i18nKey="lightdash:ui_leave_5a71afd4" /> </Button>
                    }
                >
                    <Text fw={500}> <ShuziBiText i18nKey="lightdash:ui_you_have_unsaved_changes_to_your_chart_are_you_sure_you_want_to_leave_without_saving_42bfb0c2" /> </Text>
                </MantineModal>
            )}

            <PageHeader
                mobileLayout={!isEditMode ? 'content' : undefined}
                variant="query"
            >
                <HeaderMain>
                    {savedChart && projectUuid && (
                        <>
                            {compact && !isFullscreen && (
                                <HeaderBreadcrumbs>
                                    <TitleBreadCrumbs
                                        projectUuid={projectUuid}
                                        spaceUuid={savedChart.spaceUuid}
                                        spaceName={savedChart.spaceName}
                                        dashboardUuid={savedChart.dashboardUuid}
                                        dashboardSlug={savedChart.dashboardSlug}
                                        dashboardName={savedChart.dashboardName}
                                    />
                                </HeaderBreadcrumbs>
                            )}
                            <HeaderTitle
                                gap={4}
                                data-tour-scope="manage:VerifiedContent"
                                data-tour-step="1"
                                data-tour-route="/projects/:projectUuid/saved/:savedQueryUuid"
                                data-tour-label="Inspect the saved verified chart"
                                data-tour-busy='[data-tour-anchor="verified-edit-pending"]'
                                data-tour-docs="explore/verified-content.mdx#who-can-edit-or-delete-verified-content:1-2"
                                data-tour-return="none"
                                data-tour-resultdocs="explore/verified-content.mdx#what-happens-to-verification-when-content-is-edited:li1"
                                data-tour-anchor={
                                    isVerifiedChartSavePending
                                        ? 'verified-edit-pending'
                                        : undefined
                                }
                            >
                                <ReportHeaderStart /> {/* SHUZI-PATCH */}
                                {!compact && (
                                    <>
                                        {!isFullscreen && (
                                            <TitleBreadCrumbs
                                                projectUuid={projectUuid}
                                                spaceUuid={savedChart.spaceUuid}
                                                spaceName={savedChart.spaceName}
                                                dashboardUuid={
                                                    savedChart.dashboardUuid
                                                }
                                                dashboardSlug={
                                                    savedChart.dashboardSlug
                                                }
                                                dashboardName={
                                                    savedChart.dashboardName
                                                }
                                            />
                                        )}
                                    </>
                                )}
                                <HeaderHeading
                                    order={5}
                                    maw={500}
                                    lineClamp={compact ? 2 : 1}




                                    data-tour-scope="manage:SavedChart"
                                    data-tour-step="1"
                                    data-tour-route="/projects/:projectUuid/saved/:savedQueryUuid"
                                    data-tour-label="A saved chart keeps your query"
                                    data-tour-docs="explore/explore-view.mdx#save-your-chart:1-2"
                                    data-tour-return="none"
                                    data-tour-resultdocs="explore/explore-view.mdx#saving-to-a-space:1"
                                >
                                    {savedChart.name}
                                </HeaderHeading>
                                {savedChart.hasUnpublishedChanges && (
                                    <Tooltip
                                        label={shuziBiTranslate("lightdash:ui_only_you_can_see_these_changes_a_reviewer_can_write_them_back_to_the_repo_from_content_review_6ea0adab")}
                                        maw={280}
                                    >
                                        <Badge
                                            color="yellow"
                                            variant="dot"
                                            size="sm"
                                        > <ShuziBiText i18nKey="lightdash:ui_unpublished_changes_8bebed62" /> </Badge>
                                    </Tooltip>
                                )}
                                {!!savedChart.draftsAwaitingReview && (
                                    <Badge
                                        component={Link}
                                        to={`/generalSettings/projectManagement/${savedChart.projectUuid}/contentReview`}
                                        color="blue"
                                        variant="dot"
                                        size="sm"
                                    >
                                        {savedChart.draftsAwaitingReview} <ShuziBiText i18nKey="lightdash:ui_draft_467c9694" /> {savedChart.draftsAwaitingReview === 1
                                            ? ''
                                            : 's'}{' '} <ShuziBiText i18nKey="lightdash:ui_to_review_45b12d99" /> </Badge>
                                )}
                                {contentReview.pendingRequest && (
                                    <PendingReviewBadge
                                        request={contentReview.pendingRequest}
                                    />
                                )}
                                {isChartVerified && (
                                    <Tooltip
                                        label={
                                            savedChart?.verification?.verifiedBy
                                                ? shuziBiTranslate("lightdash:template_6fb53d713c51", {v0: String(savedChart.verification.verifiedBy.firstName), v1: String(savedChart.verification.verifiedBy.lastName)})
                                                : 'Verified'
                                        }
                                        zIndex={10000}
                                    >
                                        <IconCircleCheckFilled
                                            size={16}
                                            style={{
                                                color: 'var(--mantine-color-green-6)',
                                            }}
                                            {...verifiedTourProps}
                                        />
                                    </Tooltip>
                                )}
                                {!compact && (
                                    <>
                                        {' '}
                                        <FavoriteActionIcon
                                            size="xs"
                                            variant="transparent"
                                            isFavorite={isChartFavorited}
                                            onToggle={() => {
                                                toggleFavorite({
                                                    contentType:
                                                        ContentType.CHART,
                                                    contentUuid:
                                                        savedChart.uuid,
                                                });
                                            }}
                                        />
                                    </>
                                )}{' '}
                                {isEditMode && userCanManageChart && (
                                    <ActionIcon
                                        size="xs"
                                        disabled={updateSavedChart.isLoading}
                                        onClick={() => setIsRenamingChart(true)}
                                    >
                                        <MantineIcon icon={IconPencil} />
                                    </ActionIcon>
                                )}
                            </HeaderTitle>
                            <ChartUpdateModal
                                opened={isRenamingChart}
                                uuid={savedChart.uuid}
                                onClose={() => setIsRenamingChart(false)}
                                onConfirm={() => setIsRenamingChart(false)}
                            />
                            {!isFullscreen && (
                                <HeaderMetadata gap="xs">
                                    <UpdatedInfo
                                        updatedAt={savedChart.updatedAt}
                                        user={
                                            compact
                                                ? undefined
                                                : savedChart.updatedByUser
                                        }
                                        partiallyBold={false}
                                    />
                                    {!compact && (
                                        <ResourceInfoPopup
                                            resourceUuid={savedChart.uuid}
                                            projectUuid={projectUuid}
                                            title={savedChart.name}
                                            description={savedChart.description}
                                            slug={savedChart.slug}
                                            updatedAt={savedChart.updatedAt}
                                            spaceName={savedChart.spaceName}
                                            spaceUuid={savedChart.spaceUuid}
                                            viewStats={
                                                chartViewStats.data?.views
                                            }
                                            viewStatsResourceType="chart"
                                            firstViewedAt={
                                                chartViewStats.data
                                                    ?.firstViewedAt
                                            }
                                            withChartData={true}
                                        />
                                    )}
                                </HeaderMetadata>
                            )}
                        </>
                    )}
                </HeaderMain>
                <HeaderActions gap="xs">
                    <ReportHeaderEnd /> {/* SHUZI-PATCH */}
                    {showChartActions && (
                        <>
                            {canExploreFromHere && !compact && (
                                <ExploreFromHereButton />
                            )}
                            {userCanManageChart && (
                                <>
                                    {!isEditMode ? (
                                        <>
                                            {canEditChart && !compact && (
                                                <Button
                                                    variant="default"
                                                    size="xs"
                                                    leftSection={
                                                        <MantineIcon
                                                            icon={IconPencil}
                                                        />
                                                    }
                                                    onClick={editChart}

                                                    data-tour-anchor="edit-chart"
                                                    data-tour-hint="Edit the chart"
                                                > <ShuziBiText i18nKey="lightdash:ui_edit_chart_69cde393" /> </Button>
                                            )}
                                            <ShareShortLinkButton
                                                withLabel={compact}
                                                disabled={!isValidQuery}
                                            />
                                        </>
                                    ) : (
                                        <ChartEditActions
                                            disabled={isChartTypeAuthoring}
                                            onSaveModalOpenChange={
                                                setIsSaveModalOpen
                                            }
                                            verificationSavePrompt={
                                                verificationSavePrompt
                                            }
                                            cancelLabel={
                                                isFromDashboard
                                                    ? 'Cancel changes'
                                                    : shuziBiTranslate("lightdash:native_filters_actions_cancel")
                                            }
                                            cancelDisabled={
                                                isChartTypeAuthoring ||
                                                (isFromDashboard &&
                                                    !hasUnsavedChanges)
                                            }
                                            onCancel={handleCancelClick}
                                            trailing={
                                                isFromDashboard ? (
                                                    <Tooltip
                                                        offset={-1}
                                                        label={shuziBiTranslate("lightdash:ui_return_to_dashboard_0a06fc2a")}
                                                        position="bottom"
                                                    >
                                                        <ActionIcon
                                                            variant="default"
                                                            aria-label={shuziBiTranslate("lightdash:ui_return_to_dashboard_0a06fc2a")}
                                                            onClick={
                                                                handleGoBackClick
                                                            }
                                                        >
                                                            <MantineIcon
                                                                icon={
                                                                    IconArrowBack
                                                                }
                                                            />
                                                        </ActionIcon>
                                                    </Tooltip>
                                                ) : undefined
                                            }
                                        />
                                    )}
                                </>
                            )}
                        </>
                    )}
                    {compact && savedChart && (
                        <Button
                            variant="subtle"
                            aria-pressed={isChartFavorited}
                            leftSection={
                                <MantineIcon
                                    icon={
                                        isChartFavorited
                                            ? IconStarFilled
                                            : IconStar
                                    }
                                />
                            }
                            onClick={() =>
                                toggleFavorite({
                                    contentType: ContentType.CHART,
                                    contentUuid: savedChart.uuid,
                                })
                            }
                        >
                            {isChartFavorited ? 'Favorited' : 'Favorite'}
                        </Button>
                    )}
                    {showFullscreenToggle && (!compact || isFullscreen) && (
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
                                aria-label={
                                    isFullscreen
                                        ? 'Exit Fullscreen Mode'
                                        : 'Enter Fullscreen Mode'
                                }
                                variant="default"
                                onClick={handleToggleFullscreen}
                            >
                                <MantineIcon
                                    icon={
                                        isFullscreen
                                            ? IconMinimize
                                            : IconMaximize
                                    }
                                />
                            </ActionIcon>
                        </Tooltip>
                    )}
                    {(showChartActions || (compact && !isFullscreen)) && (
                        <ChartActionsMenu
                            host="page"
                            withLabel={compact}
                            schedulerDeepLink={schedulerDeepLink}
                            onOpenVersionHistory={() =>
                                navigate({
                                    pathname: `/projects/${projectUrlIdentifier}/saved/${savedChart?.slug}/history`,
                                })
                            }
                            onDeleted={() => {
                                if (dashboardUuid) {
                                    void navigate(
                                        `/projects/${projectUrlIdentifier}/dashboards/${dashboardIdentifier}`,
                                    );
                                } else {
                                    void navigate(`/`);
                                }
                                clearDashboardStorage();
                            }}
                            onMovedToSpace={() => {
                                clearDashboardStorage();
                                void navigate(
                                    `/projects/${projectUrlIdentifier}/saved/${savedChart?.slug}/edit`,
                                );
                            }}
                            onSlugRenamed={(slug) => {
                                const routeMode = isEditMode ? 'edit' : 'view';
                                void navigate(
                                    {
                                        pathname: `/projects/${projectUrlIdentifier}/saved/${slug}/${routeMode}`,
                                        search,
                                    },
                                    { replace: true },
                                );
                            }}
                        >
                            {compact && (
                                <>
                                    {canEditChart && (
                                        <Menu.Item
                                            leftSection={
                                                <MantineIcon
                                                    icon={IconPencil}
                                                />
                                            }
                                            onClick={editChart}
                                        > <ShuziBiText i18nKey="lightdash:ui_edit_chart_69cde393" /> </Menu.Item>
                                    )}
                                    {canExploreFromHere && (
                                        <ExploreFromHereButton asMenuItem />
                                    )}
                                </>
                            )}
                            {compact && (
                                <Menu.Item
                                    leftSection={
                                        <MantineIcon icon={IconInfoCircle} />
                                    }
                                    onClick={() => setIsDetailsOpen(true)}
                                > <ShuziBiText i18nKey="lightdash:ui_details_bd9b3216" /> </Menu.Item>
                            )}
                            {compact && showFullscreenToggle && (
                                <Menu.Item
                                    leftSection={
                                        <MantineIcon icon={IconMaximize} />
                                    }
                                    onClick={handleToggleFullscreen}
                                > <ShuziBiText i18nKey="lightdash:ui_enter_fullscreen_7a3259db" /> </Menu.Item>
                            )}
                        </ChartActionsMenu>
                    )}
                </HeaderActions>
            </PageHeader>

            {isDetailsOpen && savedChart && projectUuid && (
                <MantineModal
                    opened
                    title={shuziBiTranslate("lightdash:ui_chart_details_f9f89937")}
                    onClose={() => setIsDetailsOpen(false)}
                >
                    <ResourceInfoPopupContent
                        resourceUuid={savedChart.uuid}
                        projectUuid={projectUuid}
                        title={savedChart.name}
                        description={savedChart.description}
                        slug={savedChart.slug}
                        updatedAt={savedChart.updatedAt}
                        spaceName={savedChart.spaceName}
                        spaceUuid={savedChart.spaceUuid}
                        viewStats={chartViewStats.data?.views}
                        viewStatsResourceType="chart"
                        firstViewedAt={chartViewStats.data?.firstViewedAt}
                        withChartData={true}
                    />
                </MantineModal>
            )}
            {savedChart?.draftOverlayError ? (
                <DraftOverlayFailureAlert
                    error={savedChart.draftOverlayError}
                    contentType="chart"
                />
            ) : null}

            {savedChart?.dismissedDraftUuid ? (
                <DismissedDraftAlert
                    isReopening={isReopeningDraft}
                    onReopen={() => reopenDraft(savedChart.dismissedDraftUuid!)}
                />
            ) : null}

            {savedChart?.draftStaleness ? (
                <DraftStaleAlert
                    contentLabel="chart"
                    staleness={savedChart.draftStaleness}
                    details={draftStalenessDetails}
                    isUpdating={isRebasingDraft}
                    onUpdate={(resolutions) =>
                        rebaseDraft({
                            draftUuid: savedChart.draftStaleness!.draftUuid,
                            resolutions,
                        })
                    }
                />
            ) : null}
        </TrackSection>
    );
};

export default SavedChartsHeader;
