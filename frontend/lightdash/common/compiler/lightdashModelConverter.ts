// @ts-nocheck





import type {
    DbtColumnLightdashDimension,
    DbtModelColumn,
    DbtModelLightdashConfig,
    DbtModelNode,
} from '../types/dbt';
import type { DimensionType } from '../types/field';
import {
    type LightdashModel,
    type LightdashModelDimension,
} from '../types/lightdashModel';





export function convertLightdashModelToDbtModel(
    model: LightdashModel,
    sourcePath?: string,
): DbtModelNode {

    const uniqueId = `model.lightdash.${model.name}`;



    const sqlFrom = model.sql_from;


    const columns: Record<string, DbtModelColumn> = {};

    model.dimensions.forEach((dimension: LightdashModelDimension) => {


        const dimensionConfig: DbtColumnLightdashDimension = {
            name: dimension.name,
            label: dimension.label,
            type: dimension.type,
            description: dimension.description,
            sql: dimension.sql,
            time_intervals: dimension.time_intervals,
            hidden: dimension.hidden,
            round: dimension.round,
            format: dimension.format,
            group_label: dimension.group_label,
            groups: dimension.groups,
            colors: dimension.colors,
            urls: dimension.urls,
            required_attributes: dimension.required_attributes,
            any_attributes: dimension.any_attributes,
            ai_hint: dimension.ai_hint,
            tags: dimension.tags,
            compact: dimension.compact,
        };

        columns[dimension.name] = {
            name: dimension.name,
            description: dimension.description,
            data_type: dimension.type as DimensionType,
            meta: {
                dimension: dimensionConfig,

                metrics: dimension.metrics,

                additional_dimensions: dimension.additional_dimensions,
            },
        };
    });



    const modelConfig: DbtModelLightdashConfig = {
        label: model.label,
        description: model.description,
        metrics: model.metrics,
        sets: model.sets,
        order_fields_by: model.order_fields_by,
        group_label: model.group_label,
        groups: model.groups,
        sql_filter: model.sql_filter,
        sql_where: model.sql_where,
        sql_from: sqlFrom,
        required_attributes: model.required_attributes,
        any_attributes: model.any_attributes,
        group_details: model.group_details,
        default_time_dimension: model.default_time_dimension,
        spotlight: model.spotlight,
        joins: model.joins,
        required_filters: model.required_filters,
        default_filters: model.default_filters,
        explores: model.explores,
        hidden: model.hidden,
        ai_hint: model.ai_hint,
        parameters: model.parameters,
        primary_key: model.primary_key,
        pre_aggregates: model.pre_aggregates,
    };



    return {
        unique_id: uniqueId,
        resource_type: 'model',
        name: model.name,
        database: 'db-error',
        schema: 'schema-error',
        alias: model.name,
        description: model.description || '',
        columns,
        meta: modelConfig,
        config: {
            materialized: 'view',
            meta: modelConfig,
        },
        tags: [],
        path: sourcePath ?? `lightdash/models/${model.name}.yml`,
        patch_path: `lightdash://${sourcePath ?? `${model.name}.yml`}`,
        depends_on: {
            nodes: [],
            macros: [],
        },
        refs: [],
        sources: [],
        compiled: true,
        compiled_code: sqlFrom,

        fqn: [model.name],
        raw_code: sqlFrom,
        language: 'sql' as const,
        package_name: 'lightdash',
        original_file_path: sourcePath ?? `lightdash/models/${model.name}.yml`,
        checksum: {
            name: 'sha256',
            checksum: '',
        },
    };
}




export function convertLightdashModelsToDbtModels(
    models: LightdashModel[],
): DbtModelNode[] {
    return models.map((model) => convertLightdashModelToDbtModel(model));
}
