// @ts-nocheck








import type {
    DbtColumnLightdashAdditionalDimension,
    DbtColumnLightdashDimension,
    DbtColumnLightdashMetric,
    DbtExploreLightdashAdditionalDimension,
    DbtModelJoin,
    DbtModelLightdashConfig,
} from './dbt';
import type { RequiredFilter } from './filterGrammar';





export type LightdashModelDimension = DbtColumnLightdashDimension & {
    name: string;
    type: NonNullable<DbtColumnLightdashDimension['type']>;
    sql: string;
    metrics?: Record<string, DbtColumnLightdashMetric>;
    additional_dimensions?: Record<string, LightdashModelAdditionalDimension>;
};





export type LightdashModelAdditionalDimension =
    DbtColumnLightdashAdditionalDimension & {
        type: NonNullable<DbtColumnLightdashDimension['type']>;
        sql: string;
    };





export type LightdashModelMetric = DbtColumnLightdashMetric;




export type LightdashModelExplore = {
    label?: string;
    description?: string;
    tags?: string | string[];

    group_label?: string;
    groups?: string[];
    joins?: DbtModelJoin[];
    required_filters?: RequiredFilter[];
    default_filters?: RequiredFilter[];





    additional_dimensions?: Record<
        string,
        DbtExploreLightdashAdditionalDimension
    >;
};








export type LightdashModel = Omit<
    DbtModelLightdashConfig,
    'joins' | 'explores' | 'sql_from'
> & {
    type: 'model' | 'model/v1beta' | 'model/v1';
    name: string;
    sql_from: string;
    label?: string;
    description?: string;
    joins?: DbtModelJoin[];
    explores?: Record<string, LightdashModelExplore>;
    dimensions: LightdashModelDimension[];
};

export type LightdashModelWithSource = LightdashModel & {

    sourcePath: string;
};
