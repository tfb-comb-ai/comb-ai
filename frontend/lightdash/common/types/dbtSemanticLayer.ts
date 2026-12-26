// @ts-nocheck
import { type AnyType } from './any';







export enum MetricFlowAggregation {
    SUM = 'sum',
    MIN = 'min',
    MAX = 'max',
    COUNT_DISTINCT = 'count_distinct',
    SUM_BOOLEAN = 'sum_boolean',
    AVERAGE = 'average',
    PERCENTILE = 'percentile',
    MEDIAN = 'median',
    COUNT = 'count',
}

export type DbtSemanticMeasureAggParams = {
    percentile: number | null;
    use_discrete_percentile?: boolean;
    use_approximate_percentile?: boolean;
};







export type DbtSemanticConfig = {
    meta?: {
        hidden?: boolean | null;
        group_label?: string | null;
    } | null;
};

export type DbtSemanticMeasure = {
    name: string;
    agg: MetricFlowAggregation;
    description?: string | null;
    label?: string | null;
    create_metric?: boolean;
    expr?: string | null;
    agg_params?: DbtSemanticMeasureAggParams | null;
    agg_time_dimension?: string | null;
    config?: DbtSemanticConfig | null;
};

export type DbtSemanticEntity = {
    name: string;
    type: 'foreign' | 'natural' | 'primary' | 'unique';
    expr?: string | null;
};

export type DbtSemanticDimension = {
    name: string;
    type: 'categorical' | 'time';
    expr?: string | null;
    config?: DbtSemanticConfig | null;
};

export type DbtSemanticModel = {
    name: string;
    unique_id: string;
    package_name?: string;
    lightdash_source_name?: string;

    model: string;
    node_relation: {
        alias: string;
        schema_name: string;
        database?: string | null;
        relation_name?: string | null;
    } | null;
    description?: string | null;
    label?: string | null;
    entities?: DbtSemanticEntity[];
    measures?: DbtSemanticMeasure[];
    dimensions?: DbtSemanticDimension[];
    depends_on?: { nodes?: string[] };
};


export type DbtSemanticWhereFilter = {
    where_sql_template?: string | null;
};





export type DbtSemanticFilter =
    | string
    | { where_filters?: DbtSemanticWhereFilter[] | null }
    | null;

export type DbtSemanticMetricInputMeasure = {
    name: string;
    filter?: DbtSemanticFilter;
    alias?: string | null;
};





export type DbtSemanticMetricInput = {
    name: string;
    filter?: DbtSemanticFilter;
    alias?: string | null;
    offset_window?: AnyType | null;
    offset_to_grain?: string | null;
};





export type DbtSemanticMetricAggregationParams = {
    semantic_model: string;
    agg: MetricFlowAggregation;
    agg_params?: DbtSemanticMeasureAggParams | null;
    expr?: string | null;
    agg_time_dimension?: string | null;
};

export type DbtSemanticMetricTypeParams = {
    measure?: DbtSemanticMetricInputMeasure | null;
    numerator?: DbtSemanticMetricInput | null;
    denominator?: DbtSemanticMetricInput | null;
    expr?: string | null;
    metrics?: DbtSemanticMetricInput[] | null;
    metric_aggregation_params?: DbtSemanticMetricAggregationParams | null;
};

export type DbtSemanticMetricType =
    | 'simple'
    | 'ratio'
    | 'cumulative'
    | 'derived'
    | 'conversion';

export type DbtSemanticMetric = {
    name: string;
    unique_id: string;
    package_name?: string;
    lightdash_source_name?: string;
    type: DbtSemanticMetricType;
    type_params: DbtSemanticMetricTypeParams;
    label?: string | null;
    description?: string | null;
    filter?: DbtSemanticFilter;
    config?: DbtSemanticConfig | null;
    depends_on?: { nodes?: string[] };
};
