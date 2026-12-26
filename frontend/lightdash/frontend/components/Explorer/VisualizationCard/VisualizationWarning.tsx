// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    getItemLabel,
    getUnusedDimensions,
    type ChartConfig,
    type ItemsMap,
    type MetricQuery,
    type PivotConfiguration,
} from '@lightdash/common';
import { Badge, List, Tooltip } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import isEqual from 'lodash/isEqual';
import { useMemo, type FC } from 'react';
import { type InfiniteQueryResults } from '../../../hooks/useQueryResults';
import MantineIcon from '../../common/MantineIcon';

export type PivotMismatchWarningProps = {
    dirtyPivotConfiguration: PivotConfiguration | undefined;
    chartConfig: ChartConfig;
    resultsData: Pick<
        InfiniteQueryResults,
        | 'isFetchingRows'
        | 'isInitialLoading'
        | 'isFetchingFirstPage'
        | 'pivotDetails'
    > & { metricQuery?: MetricQuery; fields?: ItemsMap };
    isLoading: boolean;
    maxColumnLimit: number | undefined;
};

const VisualizationWarning: FC<PivotMismatchWarningProps> = ({
    dirtyPivotConfiguration,
    chartConfig,
    resultsData,
    isLoading,
    maxColumnLimit,
}) => {
    const dirtyPivotDimensions = useMemo(
        () =>
            (dirtyPivotConfiguration?.groupByColumns ?? []).map(
                (c: { reference: string }) => c.reference,
            ),
        [dirtyPivotConfiguration],
    );

    const isQueryFetching = Boolean(
        resultsData?.isInitialLoading ||
        resultsData?.isFetchingFirstPage ||
        resultsData?.isFetchingRows,
    );


    const shouldShowPivotColumnLimit = useMemo(() => {
        return (
            resultsData?.pivotDetails?.totalColumnCount &&
            maxColumnLimit &&
            resultsData.pivotDetails.totalColumnCount > maxColumnLimit
        );
    }, [resultsData?.pivotDetails?.totalColumnCount, maxColumnLimit]);


    const shouldShowPivotMismatch = useMemo(() => {

        const resultsPivotDimensions = (
            resultsData?.pivotDetails?.groupByColumns || []
        ).map((c: { reference: string }) => c.reference);

        if (
            resultsPivotDimensions.length === 0 &&
            dirtyPivotDimensions.length === 0
        )
            return false;

        return !isEqual(dirtyPivotDimensions, resultsPivotDimensions);
    }, [resultsData?.pivotDetails?.groupByColumns, dirtyPivotDimensions]);


    const unusedDimensionLabels = useMemo(() => {
        const { unusedDimensions } = getUnusedDimensions({
            chartType: chartConfig.type,
            chartConfig: chartConfig.config,
            pivotDimensions: dirtyPivotDimensions,
            queryDimensions: resultsData?.metricQuery?.dimensions ?? [],
        });
        return unusedDimensions.map((fieldId) => {
            const field = resultsData.fields?.[fieldId];
            return field ? getItemLabel(field) : fieldId;
        });
    }, [
        resultsData?.metricQuery?.dimensions,
        resultsData.fields,
        chartConfig?.type,
        chartConfig.config,
        dirtyPivotDimensions,
    ]);


    const messages = useMemo(() => {

        if (isLoading || isQueryFetching) return [];

        const _messages: string[] = [];
        if (unusedDimensionLabels.length > 0) {
            _messages.push(
                `Your query includes dimensions that are not used in the chart configuration (x-axis, y-axis, or group by): ${unusedDimensionLabels.map((label) => `"${label}"`).join(', ')}. Remove them from the query to avoid incorrect results.`,
            );
        }
        if (shouldShowPivotMismatch) {
            _messages.push(
                'Please re-run the query to fetch the latest data with correct group by settings.',
            );
        }
        if (shouldShowPivotColumnLimit && maxColumnLimit) {
            _messages.push(
                `This query exceeds the maximum number of columns (${maxColumnLimit}). Showing the first ${maxColumnLimit} columns.`,
            );
        }
        return _messages;
    }, [
        isLoading,
        isQueryFetching,
        shouldShowPivotMismatch,
        unusedDimensionLabels,
        shouldShowPivotColumnLimit,
        maxColumnLimit,
    ]);

    if (messages.length === 0) return null;

    return (
        <Tooltip
            label={
                messages.length === 1 ? (
                    messages[0]
                ) : (
                    <List size={'xs'} pr={'sm'}>
                        {messages.map((m, i) => (
                            <List.Item key={i}>{m}</List.Item>
                        ))}
                    </List>
                )
            }
            position={'bottom'}
        >
            <Badge
                leftSection={<MantineIcon icon={IconAlertCircle} size={'sm'} />}
                color="yellow"
                variant="outline"
            > <ShuziBiText i18nKey="lightdash:ui_results_may_be_incorrect_5dc7c0f4" /> </Badge>
        </Tooltip>
    );
};

export default VisualizationWarning;
