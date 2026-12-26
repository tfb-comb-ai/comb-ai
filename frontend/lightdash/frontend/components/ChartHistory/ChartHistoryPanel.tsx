// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import {
    formatTimestamp,
    TimeFrames,
    type SavedChart,
} from '@lightdash/common';
import {
    ActionIcon,
    Badge,
    Box,
    Button,
    Group,
    Menu,
    NavLink,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import { IconDots, IconFileAnalytics, IconHistory } from '@tabler/icons-react';
import { memo, useEffect, useState, type FC, type ReactNode } from 'react';
import { Provider } from 'react-redux';
import ChartVersionPreviewProvider from '../../features/apps/ChartVersionPreview/ChartVersionPreviewProvider';
import {
    buildInitialExplorerState,
    createExplorerStore,
    explorerActions,
} from '../../features/explorer/store';
import { MergeProvider } from '../../features/mergeQuery/context/MergeContext';
import { useContentAuthoringEnabled } from '../../hooks/useContentAuthoringEnabled';
import { useExplorerQueryEffects } from '../../hooks/useExplorerQueryEffects';
import {
    getSavedQuery,
    useChartHistory,
    useChartVersion,
    useChartVersionRollbackMutation,
} from '../../hooks/useSavedQuery';
import { Can } from '../../providers/Ability';
import useApp from '../../providers/App/useApp';
import { ExplorerSection } from '../../providers/Explorer/types';
import NoTableIcon from '../../svgs/emptystate-no-table.svg.react';
import Callout from '../common/Callout';
import { EmptyState } from '../common/EmptyState';
import ErrorState from '../common/ErrorState';
import InlineErrorState from '../common/InlineErrorState';
import MantineIcon from '../common/MantineIcon';
import MantineModal from '../common/MantineModal';
import Page from '../common/Page/Page';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';
import Explorer from '../Explorer';
import classes from './ChartHistoryPanel.module.css';

const ChartHistoryContent = memo(() => {

    useExplorerQueryEffects();

    return (
        <MergeProvider>
            <Explorer hideHeader={true} />
        </MergeProvider>
    );
});

type ChartHistoryExplorerProps = {
    chartUuid: string;
    selectedVersionUuid: string | undefined;
};

const ChartHistoryExplorer = memo<ChartHistoryExplorerProps>(
    ({ chartUuid, selectedVersionUuid }) => {
const shuziBiLocale = shuziBiUseLocale();

        const { health } = useApp();
        const chartVersionQuery = useChartVersion(
            chartUuid,
            selectedVersionUuid,
        );
        const defaultLimit = health.data?.query.defaultLimit;


        const [store] = useState(() => createExplorerStore());


        useEffect(() => {
            if (!chartVersionQuery.data) return;



            const initialState = buildInitialExplorerState({
                savedChart: chartVersionQuery.data.chart,
                isEditMode: false,
                expandedSections: [ExplorerSection.VISUALIZATION],
                defaultLimit,
            });

            store.dispatch(explorerActions.reset(initialState));
        }, [chartVersionQuery.data, defaultLimit, store]);

        if (chartVersionQuery.isInitialLoading) {
            return (
                <Box mt="md">
                    <SuboptimalState title={shuziBiTranslate("lightdash:ui_loading_version_f39f0ee5")} loading />
                </Box>
            );
        }

        if (chartVersionQuery.error) {
            return (
                <InlineErrorState
                    message="Could not load this version."
                    onRetry={() => void chartVersionQuery.refetch()}
                />
            );
        }

        if (!chartVersionQuery.data) {
            return null;
        }

        return (
            <Provider store={store}>
                <ChartVersionPreviewProvider
                    versionUuid={chartVersionQuery.data.versionUuid}
                >
                    <ChartHistoryContent />
                </ChartVersionPreviewProvider>
            </Provider>
        );
    },
);

type Props = {
    chart: SavedChart;
    projectUuid: string;

    sidebarHeader: ReactNode;

    hasUnsavedEdits: boolean;

    onRestored: (chart: SavedChart) => void;

    withContainerHeight: boolean;

    withSidebarFooter: boolean;
};





const ChartHistoryPanel: FC<Props> = ({
    chart,
    projectUuid,
    sidebarHeader,
    hasUnsavedEdits,
    onRestored,
    withContainerHeight,
    withSidebarFooter,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const authoringEnabled = useContentAuthoringEnabled();
    const [userSelectedVersionUuid, selectVersionUuid] = useState<string>();
    const [isRollbackModalOpen, setIsRollbackModalOpen] = useState(false);
    const historyQuery = useChartHistory(chart.uuid);

    const selectedVersionUuid =
        userSelectedVersionUuid ?? historyQuery.data?.history[0]?.versionUuid;

    const rollbackMutation = useChartVersionRollbackMutation(chart.uuid, {
        onSuccess: async () => {
            onRestored(await getSavedQuery(chart.uuid, projectUuid));
        },
    });

    if (historyQuery.isInitialLoading) {
        return (
            <Box mt="md">
                <SuboptimalState title={shuziBiTranslate("lightdash:native_filters_autocomplete_loading")} loading />
            </Box>
        );
    }
    if (historyQuery.error) {
        return <ErrorState error={historyQuery.error.error} />;
    }

    return (
        <Page
            sidebarTitle="Versions"
            withSidebarFooter={withSidebarFooter}
            withFullHeight
            withPaddedContent
            withContainerHeight={withContainerHeight}
            sidebar={
                <Stack gap="xl" mah="100%" flex={1} className={classes.sidebar}>
                    {sidebarHeader}
                    <Stack
                        gap="xs"
                        flex="1 1 auto"
                        className={classes.versionList}
                        role="group"
                        aria-label={shuziBiTranslate("lightdash:ui_chart_versions_ac875171")}
                    >
                        {historyQuery.data?.history.map((version, index) => {
                            const isSelected =
                                version.versionUuid === selectedVersionUuid;
                            const formattedTimestamp = formatTimestamp(
                                version.createdAt,
                                TimeFrames.SECOND,
                            );

                            return (
                                <Group
                                    key={version.versionUuid}
                                    gap="xs"
                                    wrap="nowrap"
                                >
                                    <NavLink
                                        component="button"
                                        type="button"
                                        className={classes.versionLink}
                                        active={isSelected}
                                        aria-label={shuziBiTranslate("lightdash:template_f061640a9837", {v0: String(formattedTimestamp)})}
                                        aria-pressed={isSelected}
                                        leftSection={
                                            <MantineIcon
                                                icon={IconFileAnalytics}
                                            />
                                        }
                                        label={formattedTimestamp}
                                        description={
                                            <Text component="span"> <ShuziBiText i18nKey="lightdash:ui_updated_by_76d525be" />{' '}
                                                {version.createdBy?.firstName}{' '}
                                                {version.createdBy?.lastName}
                                            </Text>
                                        }
                                        rightSection={
                                            index === 0 ? (
                                                <Tooltip label={shuziBiTranslate("lightdash:ui_this_is_the_current_version_0867eb11")}>
                                                    <Badge
                                                        size="xs"
                                                        color="green"
                                                    > <ShuziBiText i18nKey="lightdash:ui_current_dcf3340b" /> </Badge>
                                                </Tooltip>
                                            ) : undefined
                                        }
                                        onClick={() =>
                                            selectVersionUuid(
                                                version.versionUuid,
                                            )
                                        }
                                    />
                                    {index !== 0 && isSelected && (
                                        <Can
                                            I="manage"
                                            this={subject('SavedChart', {
                                                ...chart,
                                            })}
                                        >
                                            <Menu
                                                position="bottom-start"
                                                withArrow
                                                arrowPosition="center"
                                                offset={-4}
                                                closeOnItemClick
                                                closeOnClickOutside
                                            >
                                                <Menu.Target>
                                                    <ActionIcon
                                                        display={
                                                            authoringEnabled
                                                                ? undefined
                                                                : 'none'
                                                        }
                                                        aria-label={shuziBiTranslate("lightdash:ui_version_actions_0434a919")}
                                                    >
                                                        <MantineIcon
                                                            icon={IconDots}
                                                        />
                                                    </ActionIcon>
                                                </Menu.Target>

                                                <Menu.Dropdown maw={320}>
                                                    <Menu.Item
                                                        component="button"
                                                        role="menuitem"
                                                        leftSection={
                                                            <MantineIcon
                                                                icon={
                                                                    IconHistory
                                                                }
                                                            />
                                                        }
                                                        onClick={() => {
                                                            setIsRollbackModalOpen(
                                                                true,
                                                            );
                                                        }}
                                                    > <ShuziBiText i18nKey="lightdash:ui_restore_this_version_218109a4" /> </Menu.Item>
                                                </Menu.Dropdown>
                                            </Menu>
                                        </Can>
                                    )}
                                </Group>
                            );
                        })}
                    </Stack>
                    <Callout
                        variant="info"
                        title={shuziBiTranslate("lightdash:ui_data_freshness_c70d3f7f")}
                        flex="0 0 auto"
                    > <ShuziBiText i18nKey="lightdash:ui_version_history_preview_changes_chart_configuration_and_setup_but_always_queries_the_latest_version_of_the_data_itself_b209798f" /> </Callout>
                </Stack>
            }
        >
            {!selectedVersionUuid && (
                <EmptyState
                    maw={500}
                    icon={<NoTableIcon />}
                    title={shuziBiTranslate("lightdash:ui_select_a_version_0713dcb7")}
                />
            )}
            {selectedVersionUuid && (
                <ChartHistoryExplorer
                    key={selectedVersionUuid}
                    chartUuid={chart.uuid}
                    selectedVersionUuid={selectedVersionUuid}
                />
            )}

            <MantineModal
                opened={isRollbackModalOpen}
                onClose={() => setIsRollbackModalOpen(false)}
                title={shuziBiTranslate("lightdash:ui_restore_chart_version_dea7e220")}
                icon={IconHistory}
                cancelDisabled={rollbackMutation.isLoading}
                actions={
                    <Button
                        loading={rollbackMutation.isLoading}
                        onClick={() =>
                            selectedVersionUuid &&
                            rollbackMutation.mutate(selectedVersionUuid)
                        }
                        color="red"
                    > <ShuziBiText i18nKey="lightdash:ui_restore_486a1663" /> </Button>
                }
            >
                <Text> <ShuziBiText i18nKey="lightdash:ui_by_restoring_to_this_chart_version_a_new_version_will_be_generated_and_saved_all_previous_versions_are_still_safely_stored_and_can_be_restored_at_any_time_33331c5a" /> </Text>
                {hasUnsavedEdits && (
                    <Text mt="sm" fw={500}> <ShuziBiText i18nKey="lightdash:ui_your_unsaved_edits_in_the_chart_editor_will_be_discarded_58a35817" /> </Text>
                )}
            </MantineModal>
        </Page>
    );
};

export default ChartHistoryPanel;
