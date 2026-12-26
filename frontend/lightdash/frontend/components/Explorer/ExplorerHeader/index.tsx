// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { ExplorerHistoryControls } from "@/lightdash/adapter/history"; // SHUZI-PATCH
import { subject } from '@casl/ability';
import { Badge, Box, Button, Group, Tooltip } from '@mantine/core';
import {
    IconAlertCircle,
    IconArrowLeft,
    IconRefreshAlert,
} from '@tabler/icons-react';
import { memo, useEffect, useMemo, type FC } from 'react';
import useEmbed from '../../../ee/providers/Embed/useEmbed';
import {
    selectIsChartTypeAuthoring,
    selectIsValidQuery,
    selectQueryLimit,
    selectSavedChart,
    selectUnsavedChartVersion,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { useMergeChangeSinceRun } from '../../../features/mergeQuery/hooks/useMergeChangeSinceRun';
import useDashboardStorage from '../../../hooks/dashboard/useDashboardStorage';
import { getExplorerUrlFromCreateSavedChartVersion } from '../../../hooks/useExplorerRoute';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import useCreateInAnySpaceAccess from '../../../hooks/user/useCreateInAnySpaceAccess';
import { useVerificationSavePrompt } from '../../../hooks/useVerificationSavePrompt';
import { Can } from '../../../providers/Ability';
import { useAbilityContext } from '../../../providers/Ability/useAbilityContext';
import useApp from '../../../providers/App/useApp';
import { useIsModalHosted } from '../../../providers/Explorer/useIsModalHosted';
import MantineIcon from '../../common/MantineIcon';
import ShareShortLinkButton from '../../common/ShareShortLinkButton';
import { RefreshButton } from '../../RefreshButton';
import RefreshDbtButton from '../../RefreshDbtButton';
import SaveChartButton from '../SaveChartButton';
import { useExplorerResultsData } from '../VisualizationCard/useExplorerResultsData';
import QueryWarnings from './QueryWarnings';

const ExplorerHeader: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const { user } = useApp();
    const { content, onBackToDashboard } = useEmbed();
    const ability = useAbilityContext();


    const limit = useExplorerSelector(selectQueryLimit);
    const isValidQuery = useExplorerSelector(selectIsValidQuery);
    const { query, mergeResults, resultsData } = useExplorerResultsData();


    const reachedLimit = mergeResults ? mergeResults.mergeQuery.limit : limit;
    const showLimitWarning = useMemo(
        () =>
            !!resultsData.totalResults &&
            resultsData.totalResults >= reachedLimit,
        [resultsData.totalResults, reachedLimit],
    );
    const limitWarning = mergeResults
        ? `The merged result reached its limit of ${reachedLimit} rows, so this is the first ${reachedLimit} rows of the merge. Each query ran whole; only the merged result is cut. To see more, increase the row limit or narrow the filters on either query.`
        : `Query limit of ${limit} reached. There may be additional results that have not been displayed. To see more, increase the query limit or try narrowing filters.`;
    const queryWarnings = query.data?.warnings;


    const { sinceResults: mergeChangeSinceResults } = useMergeChangeSinceRun();
    const showMergeOutOfDate = mergeChangeSinceResults === 'sources';

    const savedChart = useExplorerSelector(selectSavedChart);

    const isChartTypeAuthoring = useExplorerSelector(
        selectIsChartTypeAuthoring,
    );

    const unsavedChartVersion = useExplorerSelector(selectUnsavedChartVersion);

    const { getHasDashboardChanges } = useDashboardStorage();

    const userCanCreateChartsInSpace = useCreateInAnySpaceAccess(
        projectUuid,
        'SavedChart',
    );

    const userCanCreateSpace = ability.can(
        'create',
        subject('Space', {
            organizationUuid: user.data?.organizationUuid,
            projectUuid,
        }),
    );
    const embed = useEmbed();
    const isEmbedded = embed.embedToken !== undefined;
    const isModalHosted = useIsModalHosted();
    const verificationSavePrompt = useVerificationSavePrompt(savedChart);
    const hasEmbedWriteActions =
        !!embed.writeActions?.spaceUuid &&
        (!!embed.writeActions.userUuid ||
            !!embed.writeActions.serviceAccountUserUuid);
    const canCreateEmbedSavedChart =
        hasEmbedWriteActions &&
        embed.embedWriteContext?.canCreateSavedChart === true;

    const buttonDisabledMessage = useMemo(() => {
        if (isChartTypeAuthoring) {
            return 'Finish editing the chart type first';
        }

        if (isEmbedded) {
            return canCreateEmbedSavedChart
                ? null
                : 'This embed token does not allow saving charts';
        }


        if (userCanCreateChartsInSpace) return null;
        if (userCanCreateSpace) return null;


        return "You don't have permission to save charts in this project";
    }, [
        canCreateEmbedSavedChart,
        isChartTypeAuthoring,
        isEmbedded,
        userCanCreateChartsInSpace,
        userCanCreateSpace,
    ]);

    const urlToShare = useMemo(() => {
        if (unsavedChartVersion) {
            const urlArgs = getExplorerUrlFromCreateSavedChartVersion(
                projectUuid,
                unsavedChartVersion,
                true,
            );
            return {
                pathname: urlArgs.pathname,
                search: `?${urlArgs.search}`,
            };
        }
    }, [unsavedChartVersion, projectUuid]);

    useEffect(() => {
        const checkReload = (event: BeforeUnloadEvent) => {
            if (getHasDashboardChanges()) {
                const message =
                    'You have unsaved changes to your dashboard! Are you sure you want to leave without saving?';
                event.returnValue = message;
                return message;
            }
        };
        window.addEventListener('beforeunload', checkReload);
        return () => {
            window.removeEventListener('beforeunload', checkReload);
        };
    }, [getHasDashboardChanges]);

    const userCanManageCompileProject = ability.can('manage', 'CompileProject');
    const backButtonLabel =
        content?.type === 'aiAgent'
            ? 'Back to AI'
            : content?.type === 'metricsCatalog'
              ? 'Back to Metrics Catalog'
              : 'Back to Dashboard';

    return (
        <Group justify="space-between">
            {typeof onBackToDashboard === 'function' && (
                <Button
                    variant="light"
                    leftSection={<MantineIcon icon={IconArrowLeft} />}
                    onClick={onBackToDashboard}
                >
                    {backButtonLabel}
                </Button>
            )}

            <Box>
                <RefreshDbtButton />
            </Box>

            <Group gap="xs">
                {showMergeOutOfDate && (
                    <Tooltip
                        w={400}
                        label={shuziBiTranslate("lightdash:ui_a_query_in_this_merge_changed_since_it_last_ran_run_the_query_to_see_the_merged_result_for_the_current_queries_c29f6fe2")}
                        position="bottom"
                    >
                        <Badge
                            leftSection={
                                <MantineIcon
                                    icon={IconRefreshAlert}
                                    size="sm"
                                />
                            }
                            color="yellow"
                            variant="outline"
                            style={{ cursor: 'help' }}
                        > <ShuziBiText i18nKey="lightdash:ui_results_out_of_date_e4ec9a9c" /> </Badge>
                    </Tooltip>
                )}

                {showLimitWarning && (
                    <Tooltip w={400} label={limitWarning} position="bottom">
                        <Badge
                            leftSection={
                                <MantineIcon
                                    icon={IconAlertCircle}
                                    size={'sm'}
                                />
                            }
                            color="yellow"
                            variant="outline"
                            style={{ cursor: 'help' }}
                        > <ShuziBiText i18nKey="lightdash:ui_results_may_be_incomplete_a4925b89" /> </Badge>
                    </Tooltip>
                )}

                {userCanManageCompileProject &&
                    queryWarnings &&
                    queryWarnings.length > 0 && (
                        <QueryWarnings queryWarnings={queryWarnings} />
                    )}

                <ExplorerHistoryControls /> {/* SHUZI-PATCH */}
                <RefreshButton size="xs" />




                {(!savedChart || (isEmbedded && !isModalHosted)) &&
                    (!isEmbedded || canCreateEmbedSavedChart) && (
                        <Tooltip
                            disabled={buttonDisabledMessage === null}
                            position="bottom"
                            label={buttonDisabledMessage}
                        >
                            <div>
                                <SaveChartButton
                                    disabled={buttonDisabledMessage !== null}
                                    verificationSavePrompt={
                                        verificationSavePrompt
                                    }
                                />
                            </div>
                        </Tooltip>
                    )}
                <Can
                    I="update"
                    this={subject('Explore', {
                        organizationUuid: user.data?.organizationUuid,
                        projectUuid,
                    })}
                >
                    <ShareShortLinkButton
                        disabled={!isValidQuery}
                        url={urlToShare}
                    />
                </Can>
            </Group>
        </Group>
    );
});

export default ExplorerHeader;
