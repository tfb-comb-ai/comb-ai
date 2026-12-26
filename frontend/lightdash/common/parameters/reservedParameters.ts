// @ts-nocheck
import { type DateZoom } from '../types/api/paginatedQuery';
import { type LightdashProjectParameter } from '../types/lightdashProjectConfig';
import {
    type ParameterDefinitions,
    type ParametersValuesMap,
    type ParameterValue,
} from '../types/parameters';
import { getGranularityReferenceValue } from '../types/timeFrames';


export type ReservedParameterContext = {
    dateZoom: DateZoom | undefined;
};





export type ReservedParameterDefinition = LightdashProjectParameter & {
    resolve: (context: ReservedParameterContext) => ParameterValue;
};


export const RESERVED_PARAMETERS: Record<string, ReservedParameterDefinition> =
    {
        date_zoom: {
            label: 'Date zoom',
            description:
                'The selected date zoom granularity in lowercase (e.g. "week"). Empty when no date zoom is selected.',
            type: 'string',
            resolve: ({ dateZoom }) =>
                dateZoom?.granularity
                    ? getGranularityReferenceValue(dateZoom.granularity)
                    : '',
        },
    };

export const getReservedParameterNames = (): string[] =>
    Object.keys(RESERVED_PARAMETERS);

export const isReservedParameterName = (name: string): boolean =>
    name in RESERVED_PARAMETERS;





export const getReservedParameterDefinitions = (): ParameterDefinitions =>
    Object.entries(RESERVED_PARAMETERS).reduce<ParameterDefinitions>(
        (acc, [name, { resolve, ...definition }]) => ({
            ...acc,
            [name]: definition,
        }),
        {},
    );




export const resolveReservedParameterValues = (
    context: ReservedParameterContext,
): ParametersValuesMap =>
    Object.entries(RESERVED_PARAMETERS).reduce<ParametersValuesMap>(
        (acc, [name, { resolve }]) => ({
            ...acc,
            [name]: resolve(context),
        }),
        {},
    );


export const getShadowedReservedNames = (
    userParameterNames: string[],
): string[] => {
    const userNames = new Set(userParameterNames);
    return getReservedParameterNames().filter((name) => userNames.has(name));
};


export const mergeReservedNames = (userParameterNames: string[]): string[] => {
    const userNames = new Set(userParameterNames);
    return [
        ...userParameterNames,
        ...getReservedParameterNames().filter((name) => !userNames.has(name)),
    ];
};





export const mergeReservedDefinitions = (
    userDefinitions: ParameterDefinitions | undefined,
): ParameterDefinitions => ({
    ...getReservedParameterDefinitions(),
    ...(userDefinitions ?? {}),
});





export const mergeReservedValues = (
    userValues: ParametersValuesMap | undefined,
    reservedValues: ParametersValuesMap,
): ParametersValuesMap => ({
    ...reservedValues,
    ...(userValues ?? {}),
});
