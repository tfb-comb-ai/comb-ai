// @ts-nocheck
import {
    getDimensions,
    getFields,
    getItemId,
    isCustomBinDimension,
    isField,
    QueryExecutionContext,
    type DataAppVizFieldMapping,
    type DataAppVizUnderlyingDataIntent,
    type DateZoom,
    type ExecuteAsyncUnderlyingDataRequestParams,
    type Explore,
    type ItemsMap,
    type MetricQuery,
    type ParametersValuesMap,
} from '@lightdash/common';
import { convertDateFilters } from '../../utils/dateFilter';
import {
    combineUnderlyingDataFilters,
    getUnderlyingDataFilterParts,
} from '../MetricQueryData/underlyingDataFilters';
import { isVizIntent, resolveVizFieldId, toVizFieldValues } from './vizIntent';

export type VizUnderlyingDataRewriteArgs = {
    projectUuid: string;

    queryUuid: string;

    fieldMapping: DataAppVizFieldMapping;
    itemsMap: ItemsMap;
    metricQuery: MetricQuery;
    explore: Explore;
    resolvedTimezone: string | undefined;
    parameters: ParametersValuesMap | undefined;
    dateZoom: DateZoom | undefined;
};

export type VizUnderlyingDataRequest = {
    method: 'POST';
    path: string;
    body: ExecuteAsyncUnderlyingDataRequestParams & {
        parameters?: ParametersValuesMap;
    };
};




export const buildVizUnderlyingDataRequest = (
    intent: unknown,
    args: VizUnderlyingDataRewriteArgs,
): VizUnderlyingDataRequest => {
    if (!isVizIntent(intent)) {
        throw new Error('Invalid underlying-data request.');
    }
    const { limit } = intent as DataAppVizUnderlyingDataIntent;

    const fieldId = resolveVizFieldId(intent, args.fieldMapping);
    const item = args.itemsMap[fieldId];
    if (!fieldId || !item) {
        throw new Error(
            `"${intent.metric}" is not bound to a query field on this chart.`,
        );
    }

    const nonBinCustomDimensions =
        args.metricQuery.customDimensions?.filter(
            (dimension) => !isCustomBinDimension(dimension),
        ) ?? [];
    const allFields = [...nonBinCustomDimensions, ...getFields(args.explore)];
    const allDimensions = [
        ...nonBinCustomDimensions,
        ...getDimensions(args.explore),
    ];

    const fieldValues = toVizFieldValues(intent.row);

    const filterParts = getUnderlyingDataFilterParts({
        item,
        value: fieldValues[fieldId] ?? { raw: null, formatted: '' },
        fieldValues,

        pivotReference: undefined,
        dateZoom: args.dateZoom,
        allDimensions,
        resolvedTimezone: args.resolvedTimezone,
    });

    const filters = combineUnderlyingDataFilters({
        filterParts,
        exploreDimensionFilters: args.metricQuery.filters?.dimensions,
        allFields,
    });

    return {
        method: 'POST',
        path: `/api/v2/projects/${args.projectUuid}/query/underlying-data`,
        body: {
            context: QueryExecutionContext.VIEW_UNDERLYING_DATA,
            underlyingDataSourceQueryUuid: args.queryUuid,


            ...(isField(item) ? { underlyingDataItemId: getItemId(item) } : {}),
            filters: convertDateFilters(filters),
            ...(args.dateZoom ? { dateZoom: args.dateZoom } : {}),
            ...(limit !== undefined ? { limit } : {}),
            ...(args.parameters && Object.keys(args.parameters).length > 0
                ? { parameters: args.parameters }
                : {}),
        },
    };
};
