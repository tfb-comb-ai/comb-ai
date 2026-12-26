// @ts-nocheck
import { Liquid } from 'liquidjs';
import { CompileError } from '../types/errors';
import { escapeParameterValue, type ParameterValue } from '../types/parameters';













const liquidSqlEngine = new Liquid({
    cache: true,
    strictVariables: false,
    strictFilters: false,
});




const LIGHTDASH_LIQUID_PATTERN =
    /\{%[^%]*(?:ld|lightdash)\.(?:parameters|query)\b/;

const UNSAFE_PARAMETER_KEY_PARTS = new Set([
    '__proto__',
    'constructor',
    'prototype',
]);

const isSafeParameterKey = (key: string) =>
    !key.split('.').some((part) => UNSAFE_PARAMETER_KEY_PARTS.has(part));





export type FieldIntrospection = {
    inQuery: boolean;
    isFiltered: boolean;
};





export type FieldsContext = Record<string, Record<string, FieldIntrospection>>;










export const buildLiquidContext = (
    parameterValuesMap: Record<string, ParameterValue>,
    fieldsContext?: FieldsContext,
    escapeString?: (value: string) => string,
): {
    ld: {
        parameters: Record<
            string,
            ParameterValue | Record<string, ParameterValue>
        >;
        query: { fields: string[]; filters: string[] };
    };
    lightdash: {
        parameters: Record<
            string,
            ParameterValue | Record<string, ParameterValue>
        >;
        query: { fields: string[]; filters: string[] };
    };
} => {
    const parameters: Record<
        string,
        ParameterValue | Record<string, ParameterValue>
    > = {};

    for (const [key, value] of Object.entries(parameterValuesMap)) {
        if (isSafeParameterKey(key)) {
            const escapedValue = escapeParameterValue(value, { escapeString });

            parameters[key] = escapedValue;





            const parts = key.split('.');
            const shortName = parts[parts.length - 1];
            if (shortName !== key) {
                parameters[shortName] = escapedValue;

                const [tableName, paramName] = parts;
                const existing = parameters[tableName];
                if (
                    existing !== undefined &&
                    typeof existing === 'object' &&
                    !Array.isArray(existing)
                ) {
                    existing[paramName] = escapedValue;
                } else {
                    parameters[tableName] = { [paramName]: escapedValue };
                }
            }
        }
    }




    const queryFields: string[] = [];
    const queryFilters: string[] = [];

    for (const [tableName, tableFields] of Object.entries(
        fieldsContext ?? {},
    )) {
        for (const [fieldName, introspection] of Object.entries(tableFields)) {
            const dottedId = `${tableName}.${fieldName}`;
            if (introspection.inQuery) {
                queryFields.push(dottedId);
            }
            if (introspection.isFiltered) {
                queryFilters.push(dottedId);
            }
        }
    }

    const query = { fields: queryFields, filters: queryFilters };

    return {
        ld: { parameters, query },
        lightdash: { parameters, query },
    };
};






















export const renderLiquidSql = (
    sql: string,
    parameterValuesMap: Record<string, ParameterValue>,
    fieldsContext?: FieldsContext,
    escapeString?: (value: string) => string,
): string => {


    if (!LIGHTDASH_LIQUID_PATTERN.test(sql)) {
        return sql;
    }

    try {
        const context = buildLiquidContext(
            parameterValuesMap,
            fieldsContext,
            escapeString,
        );
        return liquidSqlEngine.parseAndRenderSync(sql, context);
    } catch (error) {
        if (error instanceof CompileError) {
            throw error;
        }



        return sql;
    }
};
