// @ts-nocheck
import { ParseError } from '../types/errors';
import type { Explore } from '../types/explore';
import type { Metric } from '../types/field';
import type { MetricFilterRule } from '../types/filter';
import type {
    LightdashProjectConfig,
    ProjectDefaults,
} from '../types/lightdashProjectConfig';
import { TimeFrames } from '../types/timeFrames';
import type { ResolvedAdditionalTimeIntervals } from '../utils/timeFrames';

const STANDARD_TIME_FRAMES: ReadonlySet<string> = new Set(
    Object.values(TimeFrames),
);

const isStandardTimeFrame = (value: string): value is TimeFrames =>
    STANDARD_TIME_FRAMES.has(value);


const DATE_INVALID_TIME_FRAMES: ReadonlySet<TimeFrames> = new Set([
    TimeFrames.RAW,
    TimeFrames.MILLISECOND,
    TimeFrames.SECOND,
    TimeFrames.MINUTE,
    TimeFrames.HOUR,
]);

type SpotlightConfigArgs = {
    visibility?: LightdashProjectConfig['spotlight']['default_visibility'];
    categories?: string[];
    filterBy?: string[];
    segmentBy?: string[];
    defaultSegment?: string;
    defaultFilter?: MetricFilterRule;
    owner?: string;
};

const validateOwner = (owner: unknown): string | null => {
    if (typeof owner === 'string') return owner;
    if (owner !== undefined) {
        // eslint-disable-next-line no-console
        console.warn(
            `Invalid spotlight owner: expected string, got ${typeof owner}`,
        );
    }
    return null;
};




export const getSpotlightConfigurationForResource = ({
    visibility,
    categories,
    filterBy,
    segmentBy,
    defaultSegment,
    defaultFilter,
    owner,
}: SpotlightConfigArgs):
    | Pick<Explore, 'spotlight'>
    | Pick<Metric, 'spotlight'> => {
    if (visibility === undefined) {
        return {};
    }

    const validatedOwner = validateOwner(owner);

    return {
        spotlight: {
            visibility,
            categories,
            ...(filterBy ? { filterBy } : {}),
            ...(segmentBy ? { segmentBy } : {}),
            ...(defaultSegment ? { defaultSegment } : {}),
            ...(defaultFilter ? { defaultFilter } : {}),
            ...(validatedOwner ? { owner: validatedOwner } : {}),
        },
    };
};









export const getCategoriesFromResource = (
    resourceType: 'metric' | 'explore',
    resourceName: string,
    spotlightConfig: LightdashProjectConfig['spotlight'] | undefined,
    resourceCategories: string[] | undefined = [],
) => {

    const categoriesDefinedInProjectConfig =
        Object.keys(spotlightConfig?.categories || {}) || [];


    const invalidCategories = resourceCategories.filter(
        (category) => !categoriesDefinedInProjectConfig.includes(category),
    );

    if (invalidCategories.length > 0) {
        throw new ParseError(
            `Invalid spotlight categories found in ${resourceType} '${resourceName}': ${invalidCategories.join(
                ', ',
            )}. Categories must be defined in project config.`,
        );
    }

    return resourceCategories;
};

const resolveAdditionalTimeIntervalList = (
    values: (TimeFrames | string)[] | undefined,
    key: 'date' | 'timestamp',
    customGranularities: LightdashProjectConfig['custom_granularities'],
): string[] =>
    (values ?? []).reduce<string[]>((acc, raw) => {
        const upper = raw.toUpperCase();
        if (isStandardTimeFrame(upper)) {
            if (key === 'date' && DATE_INVALID_TIME_FRAMES.has(upper)) {
                // eslint-disable-next-line no-console
                console.warn(
                    `Ignoring sub-day time interval "${raw}" in defaults.additional_time_intervals.date — not valid for DATE dimensions.`,
                );
                return acc;
            }
            return [...acc, upper];
        }
        if (customGranularities?.[raw]) {
            return [...acc, raw];
        }
        // eslint-disable-next-line no-console
        console.warn(
            `Ignoring unknown time interval "${raw}" in defaults.additional_time_intervals.${key} — not a standard granularity or a defined custom_granularity.`,
        );
        return acc;
    }, []);






export const resolveAdditionalTimeIntervals = (
    additionalTimeIntervals: ProjectDefaults['additional_time_intervals'],
    customGranularities: LightdashProjectConfig['custom_granularities'],
): ResolvedAdditionalTimeIntervals => ({
    date: resolveAdditionalTimeIntervalList(
        additionalTimeIntervals?.date,
        'date',
        customGranularities,
    ),
    timestamp: resolveAdditionalTimeIntervalList(
        additionalTimeIntervals?.timestamp,
        'timestamp',
        customGranularities,
    ),
});






export const resolveGranularityLabels = (
    granularityLabels: ProjectDefaults['granularity_labels'],
): Partial<Record<TimeFrames, string>> =>
    Object.entries(granularityLabels ?? {}).reduce<
        Partial<Record<TimeFrames, string>>
    >((acc, [rawKey, label]) => {
        const upper = rawKey.toUpperCase();
        if (isStandardTimeFrame(upper)) {
            return { ...acc, [upper]: label };
        }
        // eslint-disable-next-line no-console
        console.warn(
            `Ignoring unknown granularity "${rawKey}" in defaults.granularity_labels — not a standard granularity.`,
        );
        return acc;
    }, {});
