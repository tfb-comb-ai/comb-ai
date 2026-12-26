// @ts-nocheck
import betterAjvErrors from '@sidvind/better-ajv-errors';
import Ajv from 'ajv';
import AjvErrors from 'ajv-errors';
import {
    isMap,
    isSeq,
    parseDocument,
    YAMLSeq,
    type Document,
    type YAMLMap,
} from 'yaml';
import {
    type CustomDimensionWriteback,
    type CustomMetricWriteback,
    type WritebackColumn,
} from '../../compiler/writebackColumn';
import lightdashDbtYamlSchema from '../../schemas/json/lightdash-dbt-2.0.json';
import { type DbtColumnLightdashAdditionalDimension } from '../../types/dbt';
import { ParameterError, ParseError } from '../../types/errors';
import { isCustomSqlDimension } from '../../types/field';
import {
    isDbtVersion110OrHigher,
    type SupportedDbtVersions,
} from '../../types/projects';
import { type WarehouseSqlBuilder } from '../../types/warehouse';
import {
    type YamlColumn,
    type YamlModel,
    type YamlSchema,
} from '../../types/yamlSchema';
import {
    convertCustomBinDimensionToDbt,
    convertCustomSqlDimensionToDbt,
} from '../../utils/convertCustomDimensionsToYaml';
import { convertCustomMetricToDbt } from '../../utils/convertCustomMetricsToYaml';








export default class DbtSchemaEditor {
    private readonly doc: Document;

    private readonly dbtVersion?: SupportedDbtVersions;

    constructor(
        doc: string = '',
        filename: string = '',
        dbtVersion?: SupportedDbtVersions,
    ) {
        this.doc = parseDocument(doc);
        this.dbtVersion = dbtVersion;
        const ajvCompiler = new Ajv({
            coerceTypes: true,
            allowUnionTypes: true,
            allErrors: true,
        });
        AjvErrors(ajvCompiler);
        const validate = ajvCompiler.compile<YamlSchema>(
            lightdashDbtYamlSchema,
        );
        const schemaFile: unknown = this.doc.toJS();
        if (schemaFile && !validate(schemaFile)) {
            const errors = betterAjvErrors(
                lightdashDbtYamlSchema,
                schemaFile,
                validate.errors || [],
                { indent: 2 },
            );
            throw new ParseError(`Invalid schema file: ${filename}\n${errors}`);
        }
    }

    isDbtVersion110OrHigher(): boolean {
        return isDbtVersion110OrHigher(this.dbtVersion);
    }

    findModelByName(name: string) {
        const node = this.doc.get('models');
        if (!isSeq(node)) {

            return undefined;
        }
        return node.items.find(
            (item): item is YAMLMap<unknown, unknown> =>
                isMap(item) && item.get('name') === name,
        );
    }

    getModelByName(name: string) {
        const model = this.findModelByName(name);
        if (!model) {
            throw new Error(`Model ${name} not found`);
        }
        return model;
    }

    findColumnByName(modelName: string, columnName: string) {
        const model = this.findModelByName(modelName);
        if (!model) {

            return undefined;
        }
        const columns = model.getIn(['columns']);
        if (!isSeq(columns)) {

            return undefined;
        }
        const lowerColumnName = columnName.toLowerCase();
        return columns.items.find(
            (item): item is YAMLMap<unknown, unknown> =>
                isMap(item) &&
                (item.get('name') as string)?.toLowerCase() === lowerColumnName,
        );
    }

    getColumnByName(modelName: string, columnName: string) {
        const column = this.findColumnByName(modelName, columnName);
        if (!column) {
            throw new Error(
                `Column ${columnName} not found in model ${modelName}`,
            );
        }
        return column;
    }

    hasModels() {
        const models = this.doc.get('models');
        return isSeq(models) && models.items.length > 0;
    }

    getModelColumns(modelName: string) {
        const model = this.findModelByName(modelName);
        if (!model) {

            return undefined;
        }
        const columns = model.getIn(['columns']);
        if (!isSeq(columns)) {

            return undefined;
        }
        return columns.items
            .filter(isMap)
            .map<YamlColumn>((column) => column.toJSON());
    }

    addModel(model: YamlModel): DbtSchemaEditor {
        const models = this.doc.get('models');
        if (!isSeq(models)) {

            this.doc.set('models', [model]);
        } else {

            models.items.push(model);
        }
        return this;
    }

    addColumn(modelName: string, column: YamlColumn): DbtSchemaEditor {
        const model = this.findModelByName(modelName);
        if (!model) {

            throw new Error(`Model ${modelName} not found`);
        }
        if (this.findColumnByName(modelName, column.name)) {
            throw new Error(
                `Column ${column.name} already exists in model ${modelName}`,
            );
        }


        if (!isSeq(model.get('columns'))) {
            model.set('columns', new YAMLSeq());
        }


        model.addIn(['columns'], column);

        return this;
    }

    removeColumns(modelName: string, columnNames: string[]): DbtSchemaEditor {
        const model = this.getModelByName(modelName);
        const columns = model.getIn(['columns']);
        if (!isSeq(columns)) {
            throw new Error(`Model ${modelName} has invalid columns array`);
        }
        columnNames.forEach((columnName) => {
            const lowerColumnName = columnName.toLowerCase();
            const index = columns.items.findIndex(
                (item): item is YAMLMap<unknown, unknown> =>
                    isMap(item) &&
                    (item.get('name') as string)?.toLowerCase() ===
                        lowerColumnName,
            );
            if (index !== -1) {
                model.deleteIn(['columns', index]);
            }
        });
        return this;
    }

    addCustomMetrics(metrics: CustomMetricWriteback[]): DbtSchemaEditor {
        metrics.forEach(({ field, column }) => {
            this.setColumnMeta(
                this.getWritebackColumn(column),
                ['metrics', field.name],
                convertCustomMetricToDbt(field),
            );
        });
        return this;
    }

    addCustomDimensions(
        dimensions: CustomDimensionWriteback[],
        warehouseSqlBuilder: WarehouseSqlBuilder,
    ): DbtSchemaEditor {
        dimensions.forEach((item) => {
            const node = this.getWritebackColumn(item.column);
            this.setColumnMeta(
                node,
                ['additional_dimensions', item.field.id],
                this.getCustomDimensionDefinition(item, warehouseSqlBuilder),
            );
        });
        return this;
    }

    getCustomDimensionDefinition(
        { field, column }: CustomDimensionWriteback,
        warehouseSqlBuilder: WarehouseSqlBuilder,
    ): DbtColumnLightdashAdditionalDimension {
        if (column.isScalarArrayElement) {
            throw new ParameterError(
                `Custom dimension ${field.name} is built on the elements of ${column.column}, an array of scalars, and dbt YAML has no column for the element to hold it`,
            );
        }
        if (isCustomSqlDimension(field)) {
            return convertCustomSqlDimensionToDbt(field);
        }
        return convertCustomBinDimensionToDbt({
            customDimension: field,
            baseDimensionSql: column.sql,
            warehouseSqlBuilder,
        });
    }

    private getWritebackColumn({ model, column }: WritebackColumn) {
        const node = this.findColumnByName(model, column);
        if (!node) {
            throw new ParameterError(
                `Column ${column} not found in model ${model}. Refresh the project before writing back.`,
            );
        }
        return node;
    }

    private setColumnMeta(
        column: YAMLMap<unknown, unknown>,
        path: string[],
        value: unknown,
    ) {
        const metaPath = isDbtVersion110OrHigher(this.dbtVersion)
            ? ['config', 'meta']
            : ['meta'];
        column.setIn([...metaPath, ...path], value);
    }

















    updateColumn({
        modelName,
        columnName,
        properties = {},
    }: {
        modelName: string;
        columnName: string;
        properties?: Record<string, unknown>;
    }) {
        const column = this.getColumnByName(modelName, columnName);


        function applyUpdates(path: string[], value: unknown) {
            if (value === undefined) {
                return;
            }
            if (typeof value === 'object' && value !== null) {
                const existingValue = column.getIn(path);
                if (existingValue && typeof existingValue === 'object') {
                    Object.entries(value).forEach(([key, val]) =>
                        applyUpdates([...path, key], val),
                    );
                    return;
                }
            }
            column.setIn(path, value);
        }

        Object.entries(properties).forEach(([key, value]) =>
            applyUpdates([key], value),
        );
    }


    toString(options?: { quoteChar?: `'` | `"` }): string {
        return this.doc.toString({








            singleQuote:
                options?.quoteChar && options.quoteChar === `'` ? true : null,
            lineWidth: 0,
        });
    }


    toJS(): string {
        return this.doc.toJS();
    }
}
