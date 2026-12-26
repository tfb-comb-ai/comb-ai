// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    type AdditionalMetric,
    type CreateSavedChartVersion,
    type DashboardCustomMetricAffectedChart,
    type SavedChart,
} from '@lightdash/common';
import { ActionIcon, Anchor, Group, Text, Tooltip } from '@mantine/core';
import { IconChartBar, IconHistory, IconPencil } from '@tabler/icons-react';
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useState,
    type FC,
} from 'react';
import { Provider } from 'react-redux';
import { useNavigate } from 'react-router';
import { AiAgentsLauncherModalHost } from '../../ee/features/aiCopilot/components/Launcher/AiAgentsLauncherPortal';
import {
    createExplorerStore,
    explorerActions,
    selectActiveFields,
    selectHasUnsavedChanges,
    selectSavedChart,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../features/explorer/store';
import { MergeProvider } from '../../features/mergeQuery/context/MergeContext';
import { useDashboardCustomMetricSeed } from '../../hooks/dashboard/useDashboardCustomMetricSeed';
import { useDeleteDashboardCustomMetric } from '../../hooks/dashboard/useUpdateDashboardCustomMetric';
import useToaster from '../../hooks/toaster/useToaster';
import { useChartPermissions } from '../../hooks/useChartPermissions';
import { useContentAuthoringEnabled } from '../../hooks/useContentAuthoringEnabled';
import { useExplore } from '../../hooks/useExplore';
import { useExplorerQueryEffects } from '../../hooks/useExplorerQueryEffects';
import { useSavedQuery } from '../../hooks/useSavedQuery';
import { ModalHostedContext } from '../../providers/Explorer/useIsModalHosted';
import ChartHistoryPanel from '../ChartHistory/ChartHistoryPanel';
import MantineIcon from '../common/MantineIcon';
import MantineModal from '../common/MantineModal';
import { useMantineModalClose } from '../common/MantineModal/useMantineModalClose';
import ChartUpdateModal from '../common/modal/ChartUpdateModal';
import Page from '../common/Page/Page';
import TruncatedText from '../common/TruncatedText';
import Explorer from '../Explorer';
import { useChartGalleryRightSidebar } from '../Explorer/ChartGallery/useChartGalleryRightSidebar';
import RegistryImpactPreviewModal from '../Explorer/CustomMetricModal/RegistryImpactPreviewModal';
import ExploreSideBar from '../Explorer/ExploreSideBar';
import PageSpinner from '../PageSpinner';
import { buildDashboardEditorInitialState } from './buildDashboardEditorInitialState';
import { DashboardChartEditorActionsPortalId } from './constants';
import DashboardChartEditorHeaderActions from './DashboardChartEditorHeaderActions';
import styles from './DashboardChartEditorModal.module.css';
import { useDashboardChartEditorUrlSync } from './useDashboardChartEditorUrlSync';

type HeaderActionHandlers = {
    onOpenChartPage: (target: { pathname: string; search: string }) => void;
    onOpenVersionHistory: () => void;
    onDeleted: () => void;
};

type ContentProps = HeaderActionHandlers & {
    exploreId: string;
    editChart?: SavedChart;

    handedOverChartVersion?: CreateSavedChartVersion;

    withUrlSync: boolean;

    chartOnServer: SavedChart | null;
    seededMetrics: AdditionalMetric[];
    onDirtyChange: (isDirty: boolean) => void;
    onExploreSelect: (exploreName: string) => void;
    onBackToTables: () => void;
};

const DashboardChartEditorView: FC<
    Pick<
        ContentProps,
        | 'editChart'
        | 'onExploreSelect'
        | 'onBackToTables'
        | 'onOpenChartPage'
        | 'onOpenVersionHistory'
        | 'onDeleted'
    > & {
        title: string;
    }
> = ({
    editChart,
    onExploreSelect,
    onBackToTables,
    onOpenChartPage,
    onOpenVersionHistory,
    onDeleted,
    title,
}) => {
    const rightSidebarProps = useChartGalleryRightSidebar({ enabled: true });

    return (
        <Page
            withContainerHeight
            title={title}
            sidebar={
                <ExploreSideBar
                    onExploreClick={(explore) => onExploreSelect(explore.name)}
                    onBackToTables={onBackToTables}
                />
            }
            isSidebarOpen
            {...rightSidebarProps}
            withFullHeight
            withPaddedContent
        >
            <MergeProvider savedMerge={editChart?.merge ?? null}>
                <DashboardChartEditorHeaderActions
                    onOpenChartPage={onOpenChartPage}
                    onOpenVersionHistory={onOpenVersionHistory}
                    onDeleted={onDeleted}
                />
                <Explorer />
            </MergeProvider>
        </Page>
    );
};

const DashboardChartEditorContent: FC<ContentProps> = ({
    exploreId,
    editChart,
    handedOverChartVersion,
    withUrlSync,
    chartOnServer,
    seededMetrics,
    onDirtyChange,
    onExploreSelect,
    onBackToTables,
    onOpenChartPage,
    onOpenVersionHistory,
    onDeleted,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { data } = useExplore(exploreId);



    const [store] = useState(() =>
        createExplorerStore({
            explorer: buildDashboardEditorInitialState({
                exploreId,
                editChart,
                seededMetrics,
                unsavedChartVersionOverride: handedOverChartVersion,
            }),
        }),
    );

    return (
        <Provider store={store}>
            <ExplorerEffects />
            <UnsavedChangesBridge onDirtyChange={onDirtyChange} />
            {withUrlSync && <ChartEditorUrlSync />}
            <SavedChartMetadataBridge chart={chartOnServer} />
            <DashboardChartEditorView
                editChart={editChart}
                onExploreSelect={onExploreSelect}
                onBackToTables={onBackToTables}
                onOpenChartPage={onOpenChartPage}
                onOpenVersionHistory={onOpenVersionHistory}
                onDeleted={onDeleted}
                title={data ? data.label : shuziBiTranslate("lightdash:ui_tables_83eb0717")}
            />
        </Provider>
    );
};


const ChartEditorUrlSync: FC = () => {
    useDashboardChartEditorUrlSync();
    return null;
};


const ExplorerEffects: FC = () => {
    useExplorerQueryEffects();
    return null;
};



const SavedChartMetadataBridge: FC<{ chart: SavedChart | null }> = ({
    chart,
}) => {
    const dispatch = useExplorerDispatch();
    const sessionChartUuid = useExplorerSelector(
        (state) => selectSavedChart(state)?.uuid,
    );
    useEffect(() => {
        if (!chart || chart.uuid !== sessionChartUuid) return;
        dispatch(explorerActions.setSavedChartMetadata(chart));
    }, [chart, sessionChartUuid, dispatch]);
    return null;
};



const UnsavedChangesBridge: FC<{
    onDirtyChange: (isDirty: boolean) => void;
}> = ({ onDirtyChange }) => {
    const savedChart = useExplorerSelector(selectSavedChart);
    const hasUnsavedChanges = useExplorerSelector(selectHasUnsavedChanges);
    const activeFields = useExplorerSelector(selectActiveFields);
    const isDirty = savedChart ? hasUnsavedChanges : activeFields.size > 0;

    useLayoutEffect(() => {
        onDirtyChange(isDirty);
    }, [isDirty, onDirtyChange]);
    return null;
};



const BackToDashboardAnchor: FC<{ name: string }> = ({ name }) => {
    const { requestClose } = useMantineModalClose();
    return (
        <Anchor
            component="button"
            type="button"
            c="dimmed"
            fw={500}
            underline="hover"
            truncate="end"
            maw={300}
            onClick={requestClose}
        >
            {name}
        </Anchor>
    );
};

type Props = {
    opened: boolean;

    dashboard: { uuid: string; name: string } | null;
    editChart?: SavedChart;

    handedOverChartVersion?: CreateSavedChartVersion;

    customMetricsEnabled: boolean;




    onBeforeOpenChartPage: () => void;
    onChartSaved: (chart: SavedChart) => void;
    onRegistryMetricEdited: (metric: AdditionalMetric) => void;
    onRegistryMetricDeleted: (metric: AdditionalMetric) => void;
    onClose: () => void;
};





const DashboardChartEditorModal: FC<Props> = ({
    opened,
    dashboard,
    editChart,
    handedOverChartVersion,
    customMetricsEnabled,
    onBeforeOpenChartPage,
    onChartSaved,
    onRegistryMetricEdited,
    onRegistryMetricDeleted,
    onClose,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const authoringEnabled = useContentAuthoringEnabled();
    const [pickedExploreId, setPickedExploreId] = useState<string>();
    const exploreId = editChart ? editChart.tableName : pickedExploreId;



    const { data: chartOnServer } = useSavedQuery({
        uuidOrSlug: editChart?.uuid,
        projectUuid: editChart?.projectUuid,
    });
    const chart =
        chartOnServer && chartOnServer.uuid === editChart?.uuid
            ? chartOnServer
            : editChart;

    const { canManageChart } = useChartPermissions(chart);
    const chartName = chart?.name;
    const [isRenamingChart, setIsRenamingChart] = useState(false);

    const {
        seededMetrics,
        dashboardMetricIds,
        isLoading: isSeedLoading,
    } = useDashboardCustomMetricSeed(
        customMetricsEnabled ? exploreId : undefined,
    );

    const { showToastSuccess, showToastError } = useToaster();
    const deleteRegistryMetric = useDeleteDashboardCustomMetric(
        dashboard?.uuid,
    );
    const [registryDeletePreview, setRegistryDeletePreview] = useState<{
        metric: AdditionalMetric;
        affectedCharts: DashboardCustomMetricAffectedChart[];
    } | null>(null);

    const requestRegistryMetricDelete = useCallback(
        (metric: AdditionalMetric) => {

            deleteRegistryMetric.mutate(
                {
                    metricTable: metric.table,
                    metricName: metric.name,
                    dryRun: true,
                },
                {
                    onSuccess: (result) => {
                        setRegistryDeletePreview({
                            metric,
                            affectedCharts: result.affectedCharts,
                        });
                    },
                    onError: (error) => {
                        showToastError({
                            title: shuziBiTranslate("lightdash:ui_failed_to_prepare_metric_removal_c317a3fe"),
                            subtitle: error.error?.message,
                        });
                    },
                },
            );
        },
        [deleteRegistryMetric, showToastError, shuziBiLocale],
    );

    const handleConfirmRegistryDelete = useCallback(() => {
        if (!registryDeletePreview) return;
        const { metric } = registryDeletePreview;
        deleteRegistryMetric.mutate(
            { metricTable: metric.table, metricName: metric.name },
            {
                onSuccess: () => {
                    onRegistryMetricDeleted(metric);
                    showToastSuccess({
                        title: shuziBiTranslate("lightdash:ui_custom_metric_removed_from_this_dashboard_eb20a5df"),
                    });
                    setRegistryDeletePreview(null);
                },
                onError: (error) => {
                    showToastError({
                        title: shuziBiTranslate("lightdash:ui_failed_to_remove_custom_metric_58e6ec3d"),
                        subtitle: error.error?.message,
                    });
                },
            },
        );
    }, [
        registryDeletePreview,
        deleteRegistryMetric,
        onRegistryMetricDeleted,
        showToastSuccess,
        showToastError,
    , shuziBiLocale]);



    const handleChartSaved = useCallback(
        (chart: SavedChart) => {
            setPickedExploreId(undefined);
            onChartSaved(chart);
        },
        [onChartSaved],
    );

    const modalHostValue = useMemo(
        () => ({
            isModalHosted: true,
            onChartSaved: handleChartSaved,
            dashboard: dashboard ?? undefined,
            dashboardMetricIds: customMetricsEnabled
                ? dashboardMetricIds
                : undefined,
            onRegistryMetricEdited,
            requestRegistryMetricDelete,
        }),
        [
            handleChartSaved,
            dashboard,
            dashboardMetricIds,
            customMetricsEnabled,
            onRegistryMetricEdited,
            requestRegistryMetricDelete,
        ],
    );



    const [isDirty, setIsDirty] = useState(false);
    const navigate = useNavigate();

    const closeEditor = useCallback(() => {
        setIsDirty(false);
        setPickedExploreId(undefined);
        onClose();
    }, [onClose]);







    const handleOpenChartPage = useCallback(
        (target: { pathname: string; search: string }) => {
            onBeforeOpenChartPage();
            void navigate(target, { flushSync: true });
        },
        [navigate, onBeforeOpenChartPage],
    );


    const handleDeleted = closeEditor;



    const [history, setHistory] = useState<{
        chart: SavedChart;
        hasUnsavedEdits: boolean;
    } | null>(null);
    const handleOpenVersionHistory = useCallback(() => {
        if (!chart) return;
        setHistory({ chart, hasUnsavedEdits: isDirty });
    }, [chart, isDirty]);
    const handleRestored = useCallback(
        (chart: SavedChart) => {
            setHistory(null);
            setIsDirty(false);
            handleChartSaved(chart);
        },
        [handleChartSaved],
    );


    const historySubtitle =
        dashboard && chartName ? `${dashboard.name} / ${chartName}` : chartName;

    if (!authoringEnabled) return null;

    return (
        <MantineModal
            opened={opened}
            onClose={closeEditor}
            confirmBeforeClose={isDirty}
            title={
                <Group
                    gap={6}
                    wrap="nowrap"
                    className={editChart ? styles.headerTitle : undefined}
                >
                    {dashboard && (
                        <>
                            <BackToDashboardAnchor name={dashboard.name} />
                            <Text c="dimmed" fw={500}>
                                /
                            </Text>
                        </>
                    )}
                    {editChart ? (
                        <>
                            <TruncatedText
                                fw={600}
                                fz="md"
                                maxWidth="100%"
                                miw={0}
                            >
                                {chartName ?? editChart.name}
                            </TruncatedText>
                            {dashboard && canManageChart && (
                                <Tooltip label={shuziBiTranslate("lightdash:ui_edit_name_and_description_636f9cd6")}>
                                    <ActionIcon
                                        size="xs"
                                        aria-label={shuziBiTranslate("lightdash:ui_edit_name_and_description_636f9cd6")}
                                        onClick={() => setIsRenamingChart(true)}
                                    >
                                        <MantineIcon icon={IconPencil} />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                        </>
                    ) : (
                        <Text fw={600}><ShuziBiText i18nKey="lightdash:ui_new_chart_65455440" /></Text>
                    )}
                </Group>
            }
            icon={IconChartBar}
            fullScreen
            cancelLabel={false}
            modalBodyProps={{ px: 0, py: 0 }}
            modalHeaderProps={
                editChart ? { className: styles.modalHeader } : undefined
            }
            headerActions={
                editChart ? (
                    <Group
                        id={DashboardChartEditorActionsPortalId}
                        gap="xs"
                        wrap="nowrap"
                    >
                        <AiAgentsLauncherModalHost />
                    </Group>
                ) : undefined
            }
        >
            <ModalHostedContext.Provider value={modalHostValue}>
                {isSeedLoading ? (
                    <PageSpinner />
                ) : (
                    <DashboardChartEditorContent
                        key={`${dashboard?.uuid ?? 'standalone'}-${
                            exploreId ?? 'picker'
                        }-${editChart?.uuid ?? 'new'}`}
                        exploreId={exploreId ?? ''}
                        editChart={editChart}
                        handedOverChartVersion={handedOverChartVersion}
                        withUrlSync={
                            dashboard !== null && editChart !== undefined
                        }
                        chartOnServer={
                            chartOnServer &&
                            chartOnServer.uuid === editChart?.uuid
                                ? chartOnServer
                                : null
                        }
                        seededMetrics={seededMetrics}
                        onDirtyChange={setIsDirty}
                        onExploreSelect={setPickedExploreId}
                        onBackToTables={() => setPickedExploreId(undefined)}
                        onOpenChartPage={handleOpenChartPage}
                        onOpenVersionHistory={handleOpenVersionHistory}
                        onDeleted={handleDeleted}
                    />
                )}
                <RegistryImpactPreviewModal
                    opened={registryDeletePreview !== null}
                    variant="delete"
                    metricLabel={
                        registryDeletePreview?.metric.label ??
                        registryDeletePreview?.metric.name ??
                        ''
                    }
                    affectedCharts={registryDeletePreview?.affectedCharts ?? []}
                    isSaving={deleteRegistryMetric.isLoading}
                    onBack={() => setRegistryDeletePreview(null)}
                    onConfirm={handleConfirmRegistryDelete}
                />
                {editChart && dashboard && canManageChart && (
                    <ChartUpdateModal
                        opened={isRenamingChart}
                        uuid={editChart.uuid}
                        onClose={() => setIsRenamingChart(false)}
                        onConfirm={() => setIsRenamingChart(false)}
                    />
                )}
            </ModalHostedContext.Provider>
            <MantineModal
                opened={history !== null}
                onClose={() => setHistory(null)}
                title={shuziBiTranslate("lightdash:ui_version_history_26c628bd")}
                subtitle={historySubtitle}
                icon={IconHistory}
                fullScreen
                cancelLabel={false}
                modalBodyProps={{ px: 0, py: 0 }}
            >
                {history && (
                    <ChartHistoryPanel
                        chart={history.chart}
                        projectUuid={history.chart.projectUuid}
                        sidebarHeader={
                            <Text fz="lg" fw={600} c="ldGray.9"> <ShuziBiText i18nKey="lightdash:ui_versions_e0aa2284" /> </Text>
                        }
                        hasUnsavedEdits={history.hasUnsavedEdits}
                        withContainerHeight
                        withSidebarFooter={false}
                        onRestored={handleRestored}
                    />
                )}
            </MantineModal>
        </MantineModal>
    );
};

export default DashboardChartEditorModal;
