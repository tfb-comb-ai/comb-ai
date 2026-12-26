// @ts-nocheck
import { type DateZoom } from '../types/api/paginatedQuery';
import {
    type DashboardConfig,
    type DateZoomConfig,
    type DateZoomControl,
} from '../types/dashboard';
import type { Explore } from '../types/explore';
import { DimensionType, type CompiledDimension } from '../types/field';
import type { MetricQuery } from '../types/metricQuery';
import { isCartesianChartConfig, type ChartConfig } from '../types/savedCharts';
import {
    DateGranularity,
    timeFrameToDateGranularityMap,
    type TimeFrames,
} from '../types/timeFrames';
import { getItemId } from './item';
import { getDateDimension } from './timeFrames';




export const getTimeDimensionsMap = (
    explore: Explore,
): Record<string, CompiledDimension> => {
    const map: Record<string, CompiledDimension> = {};
    for (const table of Object.values(explore.tables)) {
        for (const dim of Object.values(table.dimensions)) {
            if (
                dim.type === DimensionType.TIMESTAMP ||
                dim.type === DimensionType.DATE
            ) {
                map[getItemId(dim)] = dim;
            }
        }
    }
    return map;
};









export const resolveBaseDimension = (
    dimId: string,
    dim: CompiledDimension,
    timeDimensionsMap: Record<string, CompiledDimension>,
): CompiledDimension | undefined => {
    const { baseDimensionId } = getDateDimension(dimId);
    if (dim.timeInterval && baseDimensionId) {
        return timeDimensionsMap[baseDimensionId];
    }
    return dim;
};

export type DateZoomCapabilities = {
    availableCustomGranularities: Record<string, string>;
    hasTimestampDimension: boolean;
    hasDateDimension: boolean;
};




export const getAllDimensionsMap = (
    explore: Explore,
): Record<string, CompiledDimension> => {
    const map: Record<string, CompiledDimension> = {};
    for (const table of Object.values(explore.tables)) {
        for (const dim of Object.values(table.dimensions)) {
            map[getItemId(dim)] = dim;
        }
    }
    return map;
};








export const resolveToBaseTimeDimension = (
    dimId: string,
    allDimensionsMap: Record<string, CompiledDimension>,
    timeDimensionsMap: Record<string, CompiledDimension>,
): CompiledDimension | undefined => {
    const dim = allDimensionsMap[dimId];
    if (!dim) return undefined;



    if (dim.timeIntervalBaseDimensionName) {
        return timeDimensionsMap[
            getItemId({
                table: dim.table,
                name: dim.timeIntervalBaseDimensionName,
            })
        ];
    }


    const timeDim = timeDimensionsMap[dimId];
    if (!timeDim) return undefined;

    return resolveBaseDimension(dimId, timeDim, timeDimensionsMap);
};

export const getDateZoomCapabilities = (
    explore: Explore,
    metricQuery: MetricQuery,
): DateZoomCapabilities => {
    const allDimensions = Object.values(explore.tables).flatMap((t) =>
        Object.values(t.dimensions),
    );

    const allDimensionsMap = getAllDimensionsMap(explore);
    const timeDimensionsMap = getTimeDimensionsMap(explore);

    let hasTimestampDimension = false;
    let hasDateDimension = false;




    for (const dimId of metricQuery.dimensions) {
        const baseDim = resolveToBaseTimeDimension(
            dimId,
            allDimensionsMap,
            timeDimensionsMap,
        );

        if (baseDim) {
            if (baseDim.type === DimensionType.TIMESTAMP) {
                hasTimestampDimension = true;
            }
            if (baseDim.type === DimensionType.DATE) {
                hasDateDimension = true;
            }
        }
    }








    const availableCustomGranularities: Record<string, string> = {};
    for (const dim of allDimensions) {
        if (dim.customTimeInterval) {
            availableCustomGranularities[dim.customTimeInterval] = dim.label;
        }
    }





    for (const [tf, label] of Object.entries(explore.granularityLabels ?? {})) {
        const dateGranularity = timeFrameToDateGranularityMap[tf as TimeFrames];
        if (dateGranularity) {
            availableCustomGranularities[dateGranularity] = label;
        }
    }

    return {
        availableCustomGranularities,
        hasTimestampDimension,
        hasDateDimension,
    };
};












export const getDateZoomXAxisFieldId = (
    chartConfig: ChartConfig,
    explore: Explore | undefined,
): string | undefined => {
    if (!explore || !isCartesianChartConfig(chartConfig.config)) {
        return undefined;
    }
    const xFieldId = chartConfig.config.layout?.xField;
    if (!xFieldId) {
        return undefined;
    }
    const baseTimeDimension = resolveToBaseTimeDimension(
        xFieldId,
        getAllDimensionsMap(explore),
        getTimeDimensionsMap(explore),
    );
    return baseTimeDimension ? xFieldId : undefined;
};

export type ChartZoomableField = {
    fieldId: string;
    label: string;
    tableName: string;
};











export const getChartZoomableFields = (
    explore: Explore,
    metricQuery: MetricQuery,
): ChartZoomableField[] => {
    const allDimensionsMap = getAllDimensionsMap(explore);
    const timeDimensionsMap = getTimeDimensionsMap(explore);
    const fields: ChartZoomableField[] = [];
    const seen = new Set<string>();
    [...new Set(metricQuery.dimensions)].forEach((dimId) => {
        const dim = allDimensionsMap[dimId];
        if (!dim || seen.has(dimId)) return;
        const baseTimeDimension = resolveToBaseTimeDimension(
            dimId,
            allDimensionsMap,
            timeDimensionsMap,
        );
        if (!baseTimeDimension) return;
        seen.add(dimId);
        fields.push({
            fieldId: dimId,
            label: dim.label ?? dimId,
            tableName: dim.table,
        });
    });
    return fields;
};

export const EMPTY_DATE_ZOOM_CONFIG: DateZoomConfig = {
    controls: [],
    tileTargets: {},
};

export const normalizeDateZoomConfig = (
    config: DashboardConfig | undefined,
): DateZoomConfig => config?.dateZoomConfig ?? EMPTY_DATE_ZOOM_CONFIG;

export const isEmptyDateZoomConfig = (config: DateZoomConfig): boolean =>
    config.controls.length === 0;

export const getTileControl = (
    config: DateZoomConfig,
    tileUuid: string,
): DateZoomControl | undefined => {
    const target = config.tileTargets[tileUuid];
    return target
        ? config.controls.find((control) => control.uuid === target.controlUuid)
        : undefined;
};

export const getControlActiveGranularity = (
    control: DateZoomControl,
    runtimeGranularities: Record<string, DateGranularity | string>,
): DateGranularity | string =>
    runtimeGranularities[control.uuid] ?? control.granularity;

export type ResolveTileDateZoomArgs = {
    config: DateZoomConfig;
    tileUuid: string;
    runtimeGranularities: Record<string, DateGranularity | string>;
    globalGranularity: DateGranularity | string | undefined;
    defaultXAxisFieldId: string | undefined;
};

export const resolveTileDateZoom = ({
    config,
    tileUuid,
    runtimeGranularities,
    globalGranularity,
    defaultXAxisFieldId,
}: ResolveTileDateZoomArgs): DateZoom | undefined => {
    const target = config.tileTargets[tileUuid];
    const control = target
        ? config.controls.find((c) => c.uuid === target.controlUuid)
        : undefined;

    if (target && control) {
        const granularity = getControlActiveGranularity(
            control,
            runtimeGranularities,
        );


        return {
            granularity,
            ...(target.fieldId ? { xAxisFieldId: target.fieldId } : {}),
        };
    }


    if (globalGranularity === undefined) {
        return undefined;
    }
    return {
        granularity: globalGranularity,
        ...(defaultXAxisFieldId ? { xAxisFieldId: defaultXAxisFieldId } : {}),
    };
};



export const normalizeGranularityParam = (
    param: string,
): DateGranularity | string =>
    Object.values(DateGranularity).find(
        (grain) => grain.toLowerCase() === param.toLowerCase(),
    ) ?? param;

export const copyDateZoomTileTargets = (
    config: DateZoomConfig,
    mapping: Array<{ fromTileUuid: string; toTileUuid: string }>,
): DateZoomConfig => {
    const tileTargets = { ...config.tileTargets };
    let changed = false;
    mapping.forEach(({ fromTileUuid, toTileUuid }) => {
        const source = config.tileTargets[fromTileUuid];
        if (source) {
            tileTargets[toTileUuid] = { ...source };
            changed = true;
        }
    });
    return changed ? { ...config, tileTargets } : config;
};

export const pruneDateZoomConfig = (config: DateZoomConfig): DateZoomConfig => {
    const validControlUuids = new Set(config.controls.map((c) => c.uuid));
    const liveTargets = Object.entries(config.tileTargets).filter(
        ([, target]) => validControlUuids.has(target.controlUuid),
    );
    const referenced = new Set(
        liveTargets.map(([, target]) => target.controlUuid),
    );
    return {
        controls: config.controls.filter((c) => referenced.has(c.uuid)),
        tileTargets: Object.fromEntries(liveTargets),
    };
};







export const removeDateZoomTileTargets = (
    config: DateZoomConfig,
    tileUuids: string[],
): DateZoomConfig => {
    const removed = new Set(tileUuids);
    if (![...removed].some((uuid) => config.tileTargets[uuid])) {
        return config;
    }
    return pruneDateZoomConfig({
        ...config,
        tileTargets: Object.fromEntries(
            Object.entries(config.tileTargets).filter(
                ([uuid]) => !removed.has(uuid),
            ),
        ),
    });
};
