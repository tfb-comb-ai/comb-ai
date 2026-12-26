// @ts-nocheck




import betterAjvErrors from '@sidvind/better-ajv-errors';
import Ajv from 'ajv';
import AjvErrors from 'ajv-errors';
import {
    isReservedParameterName,
    mergeReservedNames,
} from '../parameters/reservedParameters';
import lightdashDbtYamlSchema from '../schemas/json/lightdash-dbt-2.0.json';
import { CompileError } from '../types/errors';
import type { CompiledTable, Explore, Table } from '../types/explore';
import {
    isLightdashParameterOption,
    type LightdashProjectParameter,
} from '../types/lightdashProjectConfig';
import type {
    ParameterDefinitions,
    ParametersValuesMap,
} from '../types/parameters';



export const parameterRegex =
    /\$\{(?:lightdash|ld)\.parameters\.(\w+(?:\.\w+)?)\}/g;






const parameterReferencePattern =
    /(?<![\w.])(?:lightdash|ld)\.parameters\.(\w+(?:\.\w+)?)/g;

export enum LightdashParameters {
    PREFIX = 'lightdash.parameters',
    PREFIX_SHORT = 'ld.parameters',
}

const matchAll = (input: string, regex: RegExp): string[] => {
    const matches = input.match(regex);
    if (!matches) return [];
    return matches.map((match) => match.replace(regex, '$1'));
};










export const getParameterReferences = (
    ...sources: (string | undefined)[]
): string[] => {
    const references = new Set<string>();
    sources.forEach((source) => {
        if (!source || typeof source !== 'string') return;

        matchAll(source, parameterRegex).forEach((name) =>
            references.add(name),
        );

        if (source.includes('{%')) {
            matchAll(source, parameterReferencePattern).forEach((name) =>
                references.add(name),
            );
        }
    });
    return [...references];
};

export const validateParameterReferences = (
    tableName: string,
    parameterReferences: string[],
    availableParameters: string[],
) => {
    const missingParameters = parameterReferences.filter(
        (p) => !availableParameters.includes(p),
    );

    if (missingParameters.length > 0) {



        const hints = missingParameters.reduce<string[]>((acc, missing) => {
            if (missing.includes('.')) return acc;
            const matches = availableParameters.filter((p) =>
                p.endsWith(`.${missing}`),
            );
            if (matches.length === 0) return acc;
            const suggestions = matches
                .map((m) => `\${lightdash.parameters.${m}}`)
                .join(' or ');
            acc.push(
                `"${missing}" is a model-level parameter — use the model name prefix: ${suggestions}`,
            );
            return acc;
        }, []);

        const hintMsg = hints.length > 0 ? ` Hint: ${hints.join('; ')}` : '';

        throw new CompileError(
            `Failed to compile explore "${tableName}". Missing parameters: ${missingParameters.join(
                ', ',
            )}.${hintMsg}`,
            {},
        );
    }
};







export const getAvailableParameterNames = (
    projectParameters: Record<string, LightdashProjectParameter> | undefined,
    exploreParameters: Record<string, LightdashProjectParameter> | undefined,
): string[] =>
    mergeReservedNames(
        Object.keys(projectParameters || {}).concat(
            Object.keys(exploreParameters || {}),
        ),
    );


export const hasReservedParameterReference = (
    parameterReferences: string[],
): boolean => parameterReferences.some(isReservedParameterName);






export const getMissingRequiredParameters = (
    parameterReferences: string[],
    parameterValues: ParametersValuesMap | undefined,
    parameterDefinitions: ParameterDefinitions | undefined,
): string[] =>
    parameterReferences.filter((name) => {
        if (isReservedParameterName(name)) return false;
        const hasValue = name in (parameterValues ?? {});
        const definition = parameterDefinitions?.[name];
        const hasDefault = definition !== undefined && 'default' in definition;
        return !hasValue && !hasDefault;
    });







export const getAvailableParametersFromTables = (
    includedTables: (Table | CompiledTable)[],
): Record<string, LightdashProjectParameter> =>
    includedTables.reduce((acc, table) => {
        const tableParameters = Object.keys(table.parameters || {}).reduce<
            Record<string, LightdashProjectParameter>
        >((acc2, p) => {
            const parameter = table.parameters?.[p];
            if (!parameter) {
                return acc2;
            }


            const tableName = table.originalName ?? table.name;
            const parameterKey = `${tableName}.${p}`;

            return {
                ...acc2,
                [parameterKey]: {
                    ...parameter,
                    type: parameter.type || 'string',
                },
            };
        }, {});

        return {
            ...acc,
            ...tableParameters,
        };
    }, {});


export const getExploreParameterDefinitions = (
    explore: Explore | undefined,
): Record<string, LightdashProjectParameter> =>
    explore
        ? {
              ...getAvailableParametersFromTables(
                  Object.values(explore.tables),
              ),
              ...(explore.parameters ?? {}),
          }
        : {};






export const getExploreParameterReferences = (explore: Explore): string[] => {
    const references = new Set<string>();
    explore.joinedTables.forEach((join) => {
        join.parameterReferences?.forEach((name) => references.add(name));
    });
    Object.values(explore.tables).forEach((table) => {
        table.parameterReferences?.forEach((name) => references.add(name));
        [
            ...Object.values(table.dimensions),
            ...Object.values(table.metrics),
        ].forEach((field) => {
            field.parameterReferences?.forEach((name) => references.add(name));
        });
    });
    return [...references];
};






export const getReferencedParameterDefinitions = (
    definitions: Record<string, LightdashProjectParameter>,
    references: string[] | undefined,
): Record<string, LightdashProjectParameter> =>
    Object.fromEntries(
        Object.entries(definitions).filter(([key]) =>
            references?.includes(key),
        ),
    );


export const getReferencedExploreParameterDefinitions = (
    explore: Explore,
    projectParameterDefinitions: ParameterDefinitions = {},
): ParameterDefinitions =>
    getReferencedParameterDefinitions(
        {
            ...projectParameterDefinitions,
            ...getExploreParameterDefinitions(explore),
        },
        getExploreParameterReferences(explore),
    );


export const getParameterOptionValues = (
    definition: LightdashProjectParameter,
): (string | number)[] | null =>
    definition.options
        ? definition.options.map((option) =>
              isLightdashParameterOption(option) ? option.value : option,
          )
        : null;





export const validateParameterNames = (
    parameters: Record<string, LightdashProjectParameter> | undefined,
) => {
    const validNamePattern = /^[a-zA-Z0-9_-]+$/;
    const parameterNames = Object.keys(parameters || {});
    const invalidParameters = parameterNames.filter(
        (paramName) => !validNamePattern.test(paramName),
    );
    const reservedParameters = parameterNames.filter((paramName) =>
        isReservedParameterName(paramName),
    );
    return {
        isInvalid: invalidParameters.length > 0,
        invalidParameters,
        reservedParameters,
    };
};


let cached: {
    schema: object;
    validator: ReturnType<Ajv['compile']>;
} | null = null;

const getParametersSchemaAndValidator = ():
    | { schema: object; validator: ReturnType<Ajv['compile']> }
    | undefined => {
    if (!cached) {
        const parametersSchema =
            lightdashDbtYamlSchema.$defs?.modelMeta?.properties?.parameters;
        if (!parametersSchema) {
            // eslint-disable-next-line no-console
            console.warn(
                'Parameters schema not found in lightdash-dbt-2.0.json — expected $defs.modelMeta.properties.parameters. Skipping parameter config validation.',
            );
            return undefined;
        }
        const ajv = new Ajv({
            coerceTypes: true,
            allowUnionTypes: true,
            allErrors: true,
        });
        AjvErrors(ajv);
        cached = {
            schema: parametersSchema,
            validator: ajv.compile(parametersSchema),
        };
    }
    return cached;
};




export const validateParameterConfiguration = (
    parameters: Record<string, LightdashProjectParameter> | undefined,
): { isValid: boolean; error: string | null } => {
    if (!parameters || Object.keys(parameters).length === 0) {
        return { isValid: true, error: null };
    }

    const schemaAndValidator = getParametersSchemaAndValidator();
    if (!schemaAndValidator) {
        return { isValid: true, error: null };
    }

    const { schema, validator } = schemaAndValidator;

    if (!validator(parameters)) {
        const error = betterAjvErrors(
            schema,
            parameters,
            validator.errors || [],
            { indent: 2 },
        );
        return {
            isValid: false,
            error: error || 'Invalid parameter configuration',
        };
    }

    return { isValid: true, error: null };
};
