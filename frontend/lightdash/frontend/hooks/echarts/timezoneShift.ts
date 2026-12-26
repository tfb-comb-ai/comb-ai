// @ts-nocheck
import {
    assertUnreachable,
    extractableTimeFrames,
    isCalendarValueItem,
    isDimension,
    parseCalendarValueUTC,
    parseTimestampValueUTC,
    shouldShiftItemTimezone,
    TimeFrames,
    type CartesianChart,
    type ItemsMap,
} from '@lightdash/common';
import dayjs from 'dayjs';
import timezonePlugin from 'dayjs/plugin/timezone';
import utcPlugin from 'dayjs/plugin/utc';

dayjs.extend(utcPlugin);
dayjs.extend(timezonePlugin);



export const TIME_INTERVALS_FOR_CATEGORY_AXIS: TimeFrames[] = [
    TimeFrames.WEEK,
    TimeFrames.MONTH,
    TimeFrames.QUARTER,
    TimeFrames.YEAR,
];

export type TimezoneShiftedField = {
    fieldId: string;
    timezone: string;
    flipAxes: boolean;
};

type DetectedTimezoneAxisField = TimezoneShiftedField & {
    timeInterval: TimeFrames;
};






export type DetectedTimeAxisField = TimezoneShiftedField;




export type AxisTimezoneConfig = {
    timeAxisField: DetectedTimeAxisField | undefined;
    axisTimezone: string | undefined;
    axisDisplayTimezone: string | undefined;
};

const getTimezoneOffsetMs = (ms: number, timezone: string): number =>
    dayjs(ms).tz(timezone).utcOffset() * 60_000;

const shiftRawToTimezoneWallClockMs = (
    raw: unknown,
    timezone: string,
): number | undefined => {
    if (raw === null || raw === undefined) return undefined;
    let ms: number;
    if (typeof raw === 'number') ms = raw;
    else if (raw instanceof Date) ms = raw.getTime();
    else ms = new Date(String(raw)).getTime();
    if (!Number.isFinite(ms)) return undefined;
    return ms + getTimezoneOffsetMs(ms, timezone);
};

const detectTimezoneShiftedField = ({
    validCartesianConfig,
    itemsMap,
    resolvedTimezone,
}: {
    validCartesianConfig: CartesianChart | undefined;
    itemsMap: ItemsMap | undefined;
    resolvedTimezone: string | undefined;
}): DetectedTimezoneAxisField | undefined => {
    if (
        !resolvedTimezone ||
        resolvedTimezone === 'UTC' ||
        !validCartesianConfig ||
        !itemsMap
    ) {
        return undefined;
    }
    const flipAxes = !!validCartesianConfig.layout?.flipAxes;


    const timeFieldId = validCartesianConfig.layout?.xField;
    if (!timeFieldId) return undefined;
    const field = itemsMap[timeFieldId];
    if (!field || !isDimension(field)) return undefined;
    const timeInterval = field.timeInterval;
    if (!timeInterval) return undefined;


    if (
        TIME_INTERVALS_FOR_CATEGORY_AXIS.includes(timeInterval) ||
        extractableTimeFrames.has(timeInterval)
    ) {
        return undefined;
    }


    if (!shouldShiftItemTimezone(field)) {
        return undefined;
    }
    return {
        fieldId: timeFieldId,
        timezone: resolvedTimezone,
        flipAxes,
        timeInterval,
    };
};

export const resolveAxisTimezone = (params: {
    validCartesianConfig: CartesianChart | undefined;
    itemsMap: ItemsMap | undefined;
    resolvedTimezone: string | undefined;
}): AxisTimezoneConfig => {
    const detectedField = detectTimezoneShiftedField(params);
    if (detectedField) {
        return {
            timeAxisField: {
                fieldId: detectedField.fieldId,
                timezone: detectedField.timezone,
                flipAxes: detectedField.flipAxes,
            },
            axisTimezone: undefined,
            axisDisplayTimezone: detectedField.timezone,
        };
    }
    return {
        timeAxisField: undefined,
        axisTimezone: params.resolvedTimezone,
        axisDisplayTimezone: undefined,
    };
};




export type CalendarTimeAxisField = TimezoneShiftedField;














export const detectCalendarTimeAxisField = ({
    validCartesianConfig,
    itemsMap,
    resolvedTimezone,
    physicalAxisType,
}: {
    validCartesianConfig: CartesianChart | undefined;
    itemsMap: ItemsMap | undefined;
    resolvedTimezone: string | undefined;
    physicalAxisType: string | undefined;
}): CalendarTimeAxisField | undefined => {
    if (!resolvedTimezone || physicalAxisType !== 'time') return undefined;
    if (!validCartesianConfig || !itemsMap) return undefined;

    const fieldId = validCartesianConfig.layout?.xField;
    if (!fieldId) return undefined;
    const field = itemsMap[fieldId];
    if (!field || !isCalendarValueItem(field)) return undefined;
    return {
        fieldId,
        timezone: 'UTC',
        flipAxes: !!validCartesianConfig.layout?.flipAxes,
    };
};



export type TimeAxisMode =
    | {


          kind: 'instant-shifted';
          fieldId: string;
          timezone: string;
          flipAxes: boolean;
      }
    | {


          kind: 'calendar';
          fieldId: string;
          flipAxes: boolean;
      }
    | {


          kind: 'plain';
          flipAxes: boolean;


          wallClockTimezone?: string;
      };






export const detectTimeAxisMode = ({
    validCartesianConfig,
    itemsMap,
    resolvedTimezone,
    physicalAxisType,
    plainWallClockTimezone,
}: {
    validCartesianConfig: CartesianChart | undefined;
    itemsMap: ItemsMap | undefined;
    resolvedTimezone: string | undefined;
    physicalAxisType: string | undefined;
    plainWallClockTimezone?: string;
}): TimeAxisMode | undefined => {
    if (!resolvedTimezone || physicalAxisType !== 'time') return undefined;
    const flipAxes = !!validCartesianConfig?.layout?.flipAxes;
    const shifted = detectTimezoneShiftedField({
        validCartesianConfig,
        itemsMap,
        resolvedTimezone,
    });
    if (shifted) {
        return {
            kind: 'instant-shifted',
            fieldId: shifted.fieldId,
            timezone: shifted.timezone,
            flipAxes,
        };
    }
    const calendar = detectCalendarTimeAxisField({
        validCartesianConfig,
        itemsMap,
        resolvedTimezone,
        physicalAxisType,
    });
    if (calendar) {
        return {
            kind: 'calendar',
            fieldId: calendar.fieldId,
            flipAxes,
        };
    }
    return {
        kind: 'plain',
        flipAxes,
        wallClockTimezone: plainWallClockTimezone,
    };
};

const SHIFTED_DIM_SUFFIX = '_ld_tz_shifted';

type EchartsDimension = string | { name?: string; [key: string]: unknown };

type EchartsSeriesShape = {
    encode?: { x?: unknown; y?: unknown; [key: string]: unknown };
    dimensions?: EchartsDimension[];
    data?: unknown[];
    [key: string]: unknown;
};

type EchartsDataset = {
    source?: unknown[];
    [key: string]: unknown;
};

export type EchartsOptionsShape = {
    dataset?: EchartsDataset | EchartsDataset[];
    series?: EchartsSeriesShape[];
    [key: string]: unknown;
};

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);

const getDimensionName = (dim: EchartsDimension): string | undefined =>
    typeof dim === 'string' ? dim : dim?.name;

const renameDimension = (
    dim: EchartsDimension,
    from: string,
    to: string,
): EchartsDimension => {
    if (typeof dim === 'string') return dim === from ? to : dim;
    return dim?.name === from ? { ...dim, name: to } : dim;
};


const mapDatasets = (
    dataset: EchartsDataset | EchartsDataset[] | undefined,
    fn: (ds: EchartsDataset) => EchartsDataset,
): EchartsDataset | EchartsDataset[] | undefined => {
    if (Array.isArray(dataset)) return dataset.map(fn);
    if (dataset) return fn(dataset);
    return dataset;
};


const shiftDatasetSources = (
    dataset: EchartsOptionsShape['dataset'],
    shifted: TimezoneShiftedField,
    shiftedDim: string,
): EchartsOptionsShape['dataset'] =>
    mapDatasets(dataset, (ds) => {
        if (!Array.isArray(ds.source)) return ds;
        const newSource = ds.source.map((row) => {
            if (!isPlainObject(row)) return row;
            const shiftedMs = shiftRawToTimezoneWallClockMs(
                row[shifted.fieldId],
                shifted.timezone,
            );
            return {
                ...row,
                [shiftedDim]: shiftedMs ?? row[shifted.fieldId] ?? null,
            };
        });
        return { ...ds, source: newSource };
    });



const shiftSeriesTupleData = (
    series: EchartsSeriesShape,
    shifted: TimezoneShiftedField,
    shiftedDim: string,
): EchartsSeriesShape => {
    if (!Array.isArray(series.data) || !series.dimensions) return series;
    const slotIdx = series.dimensions.map(getDimensionName).indexOf(shiftedDim);
    if (slotIdx < 0) return series;

    const newData = series.data.map((d) => {
        if (!isPlainObject(d) || !Array.isArray(d.value)) return d;
        const newValue = [...d.value];
        const shiftedMs = shiftRawToTimezoneWallClockMs(
            newValue[slotIdx],
            shifted.timezone,
        );
        if (shiftedMs !== undefined) newValue[slotIdx] = shiftedMs;
        return { ...d, value: newValue };
    });
    return { ...series, data: newData };
};



const renameSeriesEncoding = (
    series: EchartsSeriesShape[] | undefined,
    shifted: TimezoneShiftedField,
    shiftedDim: string,
): EchartsSeriesShape[] => {
    const which: 'x' | 'y' = shifted.flipAxes ? 'y' : 'x';
    return (series ?? []).map((s) => {
        if (s.encode?.[which] !== shifted.fieldId) return s;
        const renamed: EchartsSeriesShape = {
            ...s,
            encode: { ...s.encode, [which]: shiftedDim },
            dimensions: s.dimensions?.map((d) =>
                renameDimension(d, shifted.fieldId, shiftedDim),
            ),
        };
        return shiftSeriesTupleData(renamed, shifted, shiftedDim);
    });
};




const shiftBareArraySeriesData = (
    series: EchartsSeriesShape[] | undefined,
    shifted: TimezoneShiftedField,
): EchartsSeriesShape[] => {
    if (!series) return [];
    const axisSlot = shifted.flipAxes ? 1 : 0;
    return series.map((s) => {
        if (!Array.isArray(s.data)) return s;
        let mutated = false;
        const newData = s.data.map((d) => {
            if (!Array.isArray(d)) return d;
            const shiftedMs = shiftRawToTimezoneWallClockMs(
                d[axisSlot],
                shifted.timezone,
            );
            if (shiftedMs === undefined) return d;
            mutated = true;
            const next = [...d];
            next[axisSlot] = shiftedMs;
            return next;
        });
        return mutated ? { ...s, data: newData } : s;
    });
};




export const applyTimezoneShiftToEchartsOptions = <
    O extends EchartsOptionsShape,
>(
    options: O,
    shifted: TimezoneShiftedField,
): O => {
    const shiftedDim = `${shifted.fieldId}${SHIFTED_DIM_SUFFIX}`;
    const renamedSeries = renameSeriesEncoding(
        options.series,
        shifted,
        shiftedDim,
    );
    return {
        ...options,
        dataset: shiftDatasetSources(options.dataset, shifted, shiftedDim),
        series: shiftBareArraySeriesData(renamedSeries, shifted),
    };
};












export type MarkLineTimeNormalization = {
    flipAxes: boolean;


    instantTimezone: string | undefined;
    wallClockTimezone?: string;
};

const parseTimeAxisMarkLineValue = (
    raw: unknown,
    {
        instantTimezone,
        wallClockTimezone,
    }: Pick<MarkLineTimeNormalization, 'instantTimezone' | 'wallClockTimezone'>,
): number | undefined => {
    const toShiftedInstant = (ms: number): number | undefined =>
        Number.isFinite(ms)
            ? ms +
              (instantTimezone ? getTimezoneOffsetMs(ms, instantTimezone) : 0)
            : undefined;
    const toRawWallClockCoordinate = (ms: number): number =>
        wallClockTimezone
            ? dayjs.utc(ms).tz(wallClockTimezone, true).valueOf()
            : ms;
    if (typeof raw === 'number') return toShiftedInstant(raw);
    if (raw instanceof Date) return toShiftedInstant(raw.getTime());
    if (typeof raw !== 'string') return undefined;
    const value = raw.trim();
    const timestamp = parseTimestampValueUTC(value);
    if (timestamp) {
        const ms = timestamp.date.getTime();
        return timestamp.hasZone
            ? toShiftedInstant(ms)
            : toRawWallClockCoordinate(ms);
    }
    const calendarMs = parseCalendarValueUTC(value)?.getTime();
    return calendarMs === undefined
        ? undefined
        : toRawWallClockCoordinate(calendarMs);
};





const authoredLabelProps = (
    entry: Record<string, unknown>,
    text: string,
): Record<string, unknown> => {
    const props: Record<string, unknown> = {};
    const hasAuthoredName =
        typeof entry.name === 'string' && entry.name.trim() !== '';
    if (!hasAuthoredName) {
        props.name = text;
    }
    const label = isPlainObject(entry.label) ? entry.label : undefined;
    if (label?.formatter === undefined) {
        props.label = {
            ...label,
            formatter: hasAuthoredName ? entry.name : text,
        };
    }
    return props;
};






export const normalizeMarkLineTimeValues = <O extends EchartsOptionsShape>(
    options: O,
    normalization: MarkLineTimeNormalization,
): O => {
    if (!options.series) return options;
    const timeSlot = normalization.flipAxes ? 'yAxis' : 'xAxis';
    const series = options.series.map((s) => {
        const markLine = s.markLine;
        if (!isPlainObject(markLine) || !Array.isArray(markLine.data)) {
            return s;
        }
        let mutated = false;
        const newData = markLine.data.map((entry) => {
            if (!isPlainObject(entry) || entry.type !== undefined) return entry;
            const raw = entry[timeSlot];
            if (raw === undefined || raw === null) return entry;
            const ms = parseTimeAxisMarkLineValue(raw, normalization);
            if (ms === undefined) return entry;
            mutated = true;
            return {
                ...entry,
                ...(typeof raw === 'string'
                    ? authoredLabelProps(entry, raw.trim())
                    : {}),
                [timeSlot]: ms,
            };
        });
        return mutated ? { ...s, markLine: { ...markLine, data: newData } } : s;
    });
    return { ...options, series };
};





export const finalizeTimeAxisOptions = <O extends EchartsOptionsShape>(
    options: O,
    mode: TimeAxisMode | undefined,
): O => {
    if (!mode) return options;
    switch (mode.kind) {
        case 'instant-shifted': {
            const shifted = applyTimezoneShiftToEchartsOptions(options, {
                fieldId: mode.fieldId,
                timezone: mode.timezone,
                flipAxes: mode.flipAxes,
            });
            return normalizeMarkLineTimeValues(shifted, {
                flipAxes: mode.flipAxes,
                instantTimezone: mode.timezone,
            });
        }
        case 'calendar': {


            const anchored = applyTimezoneShiftToEchartsOptions(options, {
                fieldId: mode.fieldId,
                timezone: 'UTC',
                flipAxes: mode.flipAxes,
            });
            return normalizeMarkLineTimeValues(anchored, {
                flipAxes: mode.flipAxes,
                instantTimezone: undefined,
            });
        }
        case 'plain':
            return normalizeMarkLineTimeValues(options, {
                flipAxes: mode.flipAxes,
                instantTimezone: undefined,
                wallClockTimezone: mode.wallClockTimezone,
            });
        default:
            return assertUnreachable(mode, 'Unknown time axis mode');
    }
};
