// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { queryDataReady } from '@/lightdash/adapter/query-readiness'; // SHUZI-PATCH
import { FeatureFlags, type TimezoneSetting } from '@lightdash/common';
import {
    Box,
    Button,
    Group,
    Kbd,
    Tooltip,
    type MantineSize,
} from '@mantine/core';
import { useHotkeys, useOs } from '@mantine/hooks';
import { IconPlayerPlay } from '@tabler/icons-react';
import { memo, useCallback, useTransition, type FC } from 'react';
import {
    explorerActions,
    selectIsValidQuery,
    selectPreAggVisible,
    selectQueryLimit,
    selectTimezone,
    useExplorerDispatch,
    useExplorerSelector,
} from '../features/explorer/store';
import { useMergeSetup } from '../features/mergeQuery/hooks/useMergeSetup';
import useHealth from '../hooks/health/useHealth';
import { useExplorerQuery } from '../hooks/useExplorerQuery';
import { useServerFeatureFlag } from '../hooks/useServerOrClientFeatureFlag';
import useTracking from '../providers/Tracking/useTracking';
import { EventName } from '../types/Events';
import MantineIcon from './common/MantineIcon';
import PreAggregateStatusBadge from './PreAggregateStatusBadge';
import RunQuerySettings from './RunQuerySettings';

export const RefreshButton: FC<{ size?: MantineSize }> = memo(({ size }) => {
    const [, startTransition] = useTransition();
    const health = useHealth();
    const maxLimit = health.data?.query.maxLimit ?? 5000;

    const os = useOs();


    const limit = useExplorerSelector(selectQueryLimit);
    const isValidQuery = useExplorerSelector(selectIsValidQuery);
    const dispatch = useExplorerDispatch();
    const preAggVisible = useExplorerSelector(selectPreAggVisible);
    const timezone = useExplorerSelector(selectTimezone);

    const { data: timezoneSupportFlag } = useServerFeatureFlag(
        FeatureFlags.EnableTimezoneSupport,
    );

    const setTimeZone = useCallback(
        (newTimezone: TimezoneSetting) => {
            dispatch(explorerActions.setTimeZone(newTimezone));
        },
        [dispatch],
    );


    const { isLoading, fetchResults, cancelQuery, explore } = useExplorerQuery(); // SHUZI-PATCH

    const setRowLimit = useCallback(
        (newLimit: number) => {
            dispatch(explorerActions.setRowLimit(newLimit));
        },
        [dispatch],
    );




    const merge = useMergeSetup();
    const canRunQuery = queryDataReady(explore) && (merge.isMerging ? merge.canRun : isValidQuery); // SHUZI-PATCH


    const mergeBlockedReason =
        merge.isMerging && !merge.canRun ? merge.blockingReason : null;

    const { track } = useTracking();

    const onClick = useCallback(() => {
        if (!canRunQuery) return;
        if (merge.isMerging) {
            merge.handleRun();
        } else {
            fetchResults();
        }
        track({ name: EventName.RUN_QUERY_BUTTON_CLICKED });
    }, [fetchResults, track, canRunQuery, merge]);

    useHotkeys([['mod + enter', onClick, { preventDefault: true }]]);

    const isRunning = isLoading || !!merge.isRunning;

    return (
        <Box pos="relative">
            <Button.Group>
                <Tooltip
                    label={
                        mergeBlockedReason ?? (
                            <Group gap={4} wrap="nowrap">
                                <Kbd size="xs">
                                    {os === 'macos' || os === 'ios'
                                        ? '⌘'
                                        : 'Ctrl'}
                                </Kbd>
                                <Kbd size="xs">↵</Kbd>
                            </Group>
                        )
                    }
                    position="bottom"
                    disabled={
                        isRunning || (!canRunQuery && !mergeBlockedReason)
                    }
                >
                    <Button
                        size={size}


                        disabled={!canRunQuery && !mergeBlockedReason}
                        data-disabled={mergeBlockedReason ? true : undefined}
                        aria-disabled={mergeBlockedReason ? true : undefined}
                        leftSection={<MantineIcon icon={IconPlayerPlay} />}
                        loading={isRunning}
                        onClick={onClick}
                        data-testid="RefreshButton/RunQueryButton"




                        data-tour-anchor="run-query"
                        data-tour-hint="Run the query"
                        data-tour-scope="manage:Explore"
                        data-tour-step="2"
                        data-tour-route="/projects/:projectUuid/tables/:tableName"
                        data-tour-label="Run the query"
                        data-tour-title="Explore data"
                        data-tour-interactive="true"
                        data-tour-via='[data-tour-nav="new"] >> [data-tour-nav="new-chart"] >> [data-tour-anchor="explore-table"] >> [data-tour-anchor="explore-metric"] >> [data-tour-anchor="explore-dimension"]'
                        data-tour-docs="explore/explore-view.mdx#select-your-fields:li3"
                    > <ShuziBiText i18nKey="lightdash:ui_run_query_60a792d2" /> </Button>
                </Tooltip>

                <RunQuerySettings
                    disabled={!canRunQuery}
                    size={size}
                    maxLimit={maxLimit}
                    limit={limit}
                    onLimitChange={setRowLimit}
                    showAutoFetchSetting
                    showPreAggregateSetting={preAggVisible}
                    showTimezoneSetting={timezoneSupportFlag?.enabled ?? false}
                    timezone={timezone ?? undefined}
                    onTimezoneChange={setTimeZone}
                    isQueryRunning={isLoading}
                    onCancelQuery={() =>
                        startTransition(() => {
                            cancelQuery();
                        })
                    }
                />
            </Button.Group>
            <PreAggregateStatusBadge />
        </Box>
    );
});
