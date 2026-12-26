// @ts-nocheck
import { type DimensionType } from './field';
import type { ParameterValue } from './parameters';
import type { WarehouseTypes } from './projects';
import type { GroupType } from './table';
import { type TimeFrames } from './timeFrames';

type SpotlightCategory = {
    label: string;
    color?: string;
};

type SpotlightConfig = {
    default_visibility: 'show' | 'hide';
    categories?: {
        [yaml_reference: string]: SpotlightCategory;
    };
};

export type LightdashParameterOption = {
    label: string;
    value: string | number;
};

export const isLightdashParameterOption = (
    opt: unknown,
): opt is LightdashParameterOption =>
    typeof opt === 'object' && opt !== null && 'label' in opt && 'value' in opt;

export type LightdashProjectParameter = {
    label: string;
    description?: string;
    type?: 'string' | 'number' | 'date';
    default?: ParameterValue;
    multiple?: boolean;
    allow_custom_values?: boolean;
    options?: string[] | number[] | LightdashParameterOption[];
    options_from_dimension?: {

        model: string;
        dimension: string;
    };
};





export type WarehouseConfig = {
    type: WarehouseTypes;
};




export type ProjectDefaults = {






    case_sensitive?: boolean;







    column_totals?: boolean;





    additional_time_intervals?: {
        date?: (TimeFrames | string)[];
        timestamp?: (TimeFrames | string)[];
    };





    granularity_labels?: Record<string, string>;






    pre_aggregate_execution_fallback?: boolean;



};

export type CustomGranularity = {
    label: string;
    sql: string;
    type?: DimensionType.DATE | DimensionType.TIMESTAMP | DimensionType.STRING;
};

export type ContentAsCodeConfig = {

    sync?: boolean;

    path?: string;
};

export type LightdashProjectConfig = {
    spotlight: SpotlightConfig;
    content_as_code?: ContentAsCodeConfig;
    parameters?: Record<string, LightdashProjectParameter>;
    warehouse?: WarehouseConfig;
    defaults?: ProjectDefaults;
    custom_granularities?: Record<string, CustomGranularity>;





    table_groups?: Record<string, GroupType>;
};

export const DEFAULT_SPOTLIGHT_CONFIG: SpotlightConfig = {
    default_visibility: 'show',
};
