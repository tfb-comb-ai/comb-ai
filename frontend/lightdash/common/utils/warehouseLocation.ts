// @ts-nocheck
import { ParameterError } from '../types/errors';
import {
    DuckdbConnectionType,
    WarehouseTypes,
    type CreateWarehouseCredentials,
    type WarehouseCredentials,
    type WarehouseLocation,
} from '../types/projects';
import assertUnreachable from './assertUnreachable';

export const EMPTY_WAREHOUSE_LOCATION: WarehouseLocation = {
    database: null,
    schema: null,
};

export const hasWarehouseLocation = (location: WarehouseLocation): boolean =>
    location.database !== null || location.schema !== null;






export const normalizeWarehouseLocation = (
    location: WarehouseLocation,
): WarehouseLocation => ({
    database: location.database?.trim() || null,
    schema: location.schema?.trim() || null,
});





export const getWarehouseLocationLabels = (
    warehouseType: WarehouseTypes,
): { database: string | null; schema: string } => {
    switch (warehouseType) {
        case WarehouseTypes.BIGQUERY:
            return { database: 'GCP project', schema: 'Dataset' };
        case WarehouseTypes.DATABRICKS:
            return { database: 'Catalog', schema: 'Schema' };
        case WarehouseTypes.CLICKHOUSE:
            return { database: null, schema: 'Schema' };
        case WarehouseTypes.POSTGRES:
        case WarehouseTypes.REDSHIFT:
        case WarehouseTypes.TRINO:
        case WarehouseTypes.SNOWFLAKE:
        case WarehouseTypes.ATHENA:
        case WarehouseTypes.DUCKDB:
            return { database: 'Database', schema: 'Schema' };
        default:
            return assertUnreachable(
                warehouseType,
                `Unknown warehouse type ${warehouseType}`,
            );
    }
};


export const getWarehouseLocation = (
    credentials: CreateWarehouseCredentials | WarehouseCredentials,
): WarehouseLocation => {
    switch (credentials.type) {
        case WarehouseTypes.BIGQUERY:
            return {
                database: credentials.project,
                schema: credentials.dataset,
            };
        case WarehouseTypes.POSTGRES:
        case WarehouseTypes.REDSHIFT:
        case WarehouseTypes.TRINO:
            return {
                database: credentials.dbname,
                schema: credentials.schema,
            };
        case WarehouseTypes.SNOWFLAKE:
        case WarehouseTypes.ATHENA:
            return {
                database: credentials.database,
                schema: credentials.schema,
            };
        case WarehouseTypes.DATABRICKS:
            return {
                database: credentials.catalog ?? null,

                schema: credentials.database,
            };
        case WarehouseTypes.CLICKHOUSE:
            return { database: null, schema: credentials.schema };
        case WarehouseTypes.DUCKDB:
            switch (credentials.connectionType) {
                case DuckdbConnectionType.MOTHERDUCK:
                    return {
                        database: credentials.database,
                        schema: credentials.schema,
                    };
                case DuckdbConnectionType.DUCKLAKE:
                    return {
                        database: credentials.catalogAlias ?? null,
                        schema: credentials.schema,
                    };
                case DuckdbConnectionType.EMBEDDED:
                case DuckdbConnectionType.ANALYTICS:
                    return {
                        database: null,
                        schema: credentials.schema ?? null,
                    };
                default:
                    return assertUnreachable(
                        credentials,
                        `Unknown DuckDB connection type`,
                    );
            }
        default:
            const { type } = credentials;
            return assertUnreachable(
                credentials,
                `Unknown warehouse type ${type}`,
            );
    }
};

const unsupportedDatabaseOverride = (warehouseType: WarehouseTypes): Error =>
    new ParameterError(
        `${warehouseType} tables are not qualified by a database, so a dbt source cannot override one`,
    );






export const applyWarehouseLocation = (
    credentials: CreateWarehouseCredentials,
    location: WarehouseLocation,
): CreateWarehouseCredentials => {
    const { database, schema } = location;
    if (!hasWarehouseLocation(location)) {
        return credentials;
    }
    switch (credentials.type) {
        case WarehouseTypes.BIGQUERY:
            return {
                ...credentials,
                project: database ?? credentials.project,
                dataset: schema ?? credentials.dataset,
            };
        case WarehouseTypes.POSTGRES:
        case WarehouseTypes.REDSHIFT:
        case WarehouseTypes.TRINO:
            return {
                ...credentials,
                dbname: database ?? credentials.dbname,
                schema: schema ?? credentials.schema,
            };
        case WarehouseTypes.SNOWFLAKE:
        case WarehouseTypes.ATHENA:
            return {
                ...credentials,
                database: database ?? credentials.database,
                schema: schema ?? credentials.schema,
            };
        case WarehouseTypes.DATABRICKS:
            return {
                ...credentials,
                catalog: database ?? credentials.catalog,

                database: schema ?? credentials.database,
            };
        case WarehouseTypes.CLICKHOUSE:
            if (database !== null) {
                throw unsupportedDatabaseOverride(credentials.type);
            }
            return {
                ...credentials,
                schema: schema ?? credentials.schema,
            };
        case WarehouseTypes.DUCKDB:
            switch (credentials.connectionType) {
                case DuckdbConnectionType.MOTHERDUCK:
                    return {
                        ...credentials,
                        database: database ?? credentials.database,
                        schema: schema ?? credentials.schema,
                    };
                case DuckdbConnectionType.DUCKLAKE:
                    return {
                        ...credentials,
                        catalogAlias: database ?? credentials.catalogAlias,
                        schema: schema ?? credentials.schema,
                    };
                case DuckdbConnectionType.EMBEDDED:
                case DuckdbConnectionType.ANALYTICS:
                    throw new ParameterError(
                        'Internal DuckDB credentials cannot be used for dbt compilation',
                    );
                default:
                    return assertUnreachable(
                        credentials,
                        `Unknown DuckDB connection type`,
                    );
            }
        default:
            const { type } = credentials;
            return assertUnreachable(
                credentials,
                `Unknown warehouse type ${type}`,
            );
    }
};







export const validateWarehouseLocation = (
    credentials: CreateWarehouseCredentials | WarehouseCredentials,
    location: WarehouseLocation,
): void => {
    if (!hasWarehouseLocation(location)) {
        return;
    }
    if (
        credentials.type === WarehouseTypes.DUCKDB &&
        credentials.connectionType === DuckdbConnectionType.EMBEDDED
    ) {
        throw new ParameterError(
            'Embedded DuckDB credentials cannot be used for dbt compilation, so a dbt source cannot set a location for them',
        );
    }
    if (
        location.database !== null &&
        getWarehouseLocationLabels(credentials.type).database === null
    ) {
        throw unsupportedDatabaseOverride(credentials.type);
    }
};
