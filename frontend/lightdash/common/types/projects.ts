// @ts-nocheck
import assertUnreachable from '../utils/assertUnreachable';
import { type WeekDay } from '../utils/timeFrames';
import { type ProjectDefaults } from './lightdashProjectConfig';
import { type ProjectGroupAccess } from './projectGroupAccess';

export enum ProjectType {
    DEFAULT = 'DEFAULT',
    PREVIEW = 'PREVIEW',






    TRAINING = 'TRAINING',

}

export enum DbtProjectType {
    DBT = 'dbt',
    DBT_CLOUD_IDE = 'dbt_cloud_ide',
    GITHUB = 'github',
    GITLAB = 'gitlab',
    BITBUCKET = 'bitbucket',
    AZURE_DEVOPS = 'azure_devops',
    NONE = 'none',
    MANIFEST = 'manifest',
}

export enum WarehouseTypes {
    BIGQUERY = 'bigquery',
    POSTGRES = 'postgres',
    REDSHIFT = 'redshift',
    SNOWFLAKE = 'snowflake',
    DATABRICKS = 'databricks',
    TRINO = 'trino',
    CLICKHOUSE = 'clickhouse',
    ATHENA = 'athena',
    DUCKDB = 'duckdb',
}





export const WAREHOUSE_TYPES_WITH_OPTIONAL_USER_CREDENTIALS: WarehouseTypes[] =
    [WarehouseTypes.DATABRICKS, WarehouseTypes.TRINO, WarehouseTypes.BIGQUERY];

export const supportsOptionalUserCredentials = (
    warehouseType: WarehouseTypes | undefined,
): boolean =>
    !!warehouseType &&
    WAREHOUSE_TYPES_WITH_OPTIONAL_USER_CREDENTIALS.includes(warehouseType);

export const allowsOptionalUserCredentials = (
    credentials: WarehouseCredentials | undefined,
): boolean =>
    !!credentials &&
    supportsOptionalUserCredentials(credentials.type) &&
    (credentials.type !== WarehouseTypes.BIGQUERY ||
        credentials.allowUserCredentials === true);

export enum DuckdbConnectionType {
    MOTHERDUCK = 'motherduck',
    DUCKLAKE = 'ducklake',
    EMBEDDED = 'embedded',
    ANALYTICS = 'analytics',
}

export type SshTunnelConfiguration = {
    useSshTunnel?: boolean;
    sshTunnelHost?: string;
    sshTunnelPort?: number;
    sshTunnelUser?: string;
    sshTunnelPublicKey?: string;
    sshTunnelPrivateKey?: string;
};

export enum BigqueryAuthenticationType {
    SSO = 'sso',
    PRIVATE_KEY = 'private_key',
    ADC = 'adc',
}
export type CreateBigqueryCredentials = {
    type: WarehouseTypes.BIGQUERY;
    project: string;
    dataset: string;
    threads?: number;
    timeoutSeconds: number | undefined;
    priority: 'interactive' | 'batch' | undefined;
    authenticationType?: BigqueryAuthenticationType;


    keyfileContents: { [key: string]: string };
    requireUserCredentials?: boolean;
    allowUserCredentials?: boolean;
    retries: number | undefined;
    location: string | undefined;
    maximumBytesBilled: number | undefined;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
    executionProject?: string;
    accessUrl?: string;
};
export const sensitiveCredentialsFieldNames = [
    'user',
    'password',
    'keyfileContents',
    'personalAccessToken',
    'privateKey',
    'privateKeyPass',
    'sshTunnelPrivateKey',
    'sslcert',
    'sslkey',
    'sslrootcert',
    'token',
    'refreshToken',
    'oauthClientId',
    'oauthClientSecret',
    'accessKeyId',
    'secretAccessKey',
    'sessionToken',
] as const;
export type SensitiveCredentialsFieldNames =
    (typeof sensitiveCredentialsFieldNames)[number];
export type BigqueryCredentials = Omit<
    CreateBigqueryCredentials,
    SensitiveCredentialsFieldNames
>;

export enum DatabricksAuthenticationType {
    PERSONAL_ACCESS_TOKEN = 'personal_access_token',
    OAUTH_M2M = 'oauth_m2m',
    OAUTH_U2M = 'oauth_u2m',
}

export enum AthenaAuthenticationType {
    ACCESS_KEY = 'access_key',
    IAM_ROLE = 'iam_role',
}

export type CreateDatabricksCredentials = {
    type: WarehouseTypes.DATABRICKS;
    catalog?: string;

    database: string;
    serverHostName: string;
    httpPath: string;
    authenticationType?: DatabricksAuthenticationType;
    personalAccessToken?: string;
    refreshToken?: string;
    token?: string;
    oauthClientId?: string;
    oauthClientSecret?: string;
    requireUserCredentials?: boolean;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
    compute?: Array<{
        name: string;
        httpPath: string;
    }>;
};
export type DatabricksCredentials = Omit<
    CreateDatabricksCredentials,
    SensitiveCredentialsFieldNames
>;

export type SslConfiguration = {
    sslmode?: string;
    sslcertFileName?: string;
    sslcert?: string | null;
    sslkeyFileName?: string;
    sslkey?: string | null;
    sslrootcertFileName?: string;
    sslrootcert?: string | null;
};

export type CreatePostgresCredentials = SshTunnelConfiguration &
    SslConfiguration & {
        type: WarehouseTypes.POSTGRES;
        host: string;
        user: string;
        password: string;
        requireUserCredentials?: boolean;
        port: number;
        dbname: string;
        schema: string;
        threads?: number;
        keepalivesIdle?: number;
        searchPath?: string;
        role?: string;
        startOfWeek?: WeekDay | null;
        dataTimezone?: string;
        timeoutSeconds?: number;
    };
export type PostgresCredentials = Omit<
    CreatePostgresCredentials,
    SensitiveCredentialsFieldNames
>;
export type CreateTrinoCredentials = {
    type: WarehouseTypes.TRINO;
    host: string;
    user: string;
    password: string;
    requireUserCredentials?: boolean;
    port: number;
    dbname: string;
    schema: string;
    http_scheme: string;
    source?: string;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
};
export type TrinoCredentials = Omit<
    CreateTrinoCredentials,
    SensitiveCredentialsFieldNames
>;
export type CreateClickhouseCredentials = {
    type: WarehouseTypes.CLICKHOUSE;
    host: string;
    user: string;
    password: string;
    requireUserCredentials?: boolean;
    port: number;
    schema: string;
    secure?: boolean;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
    timeoutSeconds?: number;
};
export type ClickhouseCredentials = Omit<
    CreateClickhouseCredentials,
    SensitiveCredentialsFieldNames
>;

export type CreateAthenaCredentials = {
    type: WarehouseTypes.ATHENA;
    region: string;
    database: string;
    schema: string;
    s3StagingDir: string;
    s3DataDir?: string;
    authenticationType?: AthenaAuthenticationType;
    accessKeyId?: string;
    secretAccessKey?: string;
    sessionToken?: string;
    assumeRoleArn?: string;
    assumeRoleExternalId?: string;
    workGroup?: string;
    threads?: number;
    numRetries?: number;
    requireUserCredentials?: boolean;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
};

export type AthenaCredentials = Omit<
    CreateAthenaCredentials,
    SensitiveCredentialsFieldNames
>;

export type CreateDuckdbMotherduckCredentials = {
    type: WarehouseTypes.DUCKDB;
    connectionType: DuckdbConnectionType.MOTHERDUCK;
    database: string;
    schema: string;
    token: string;
    threads?: number;
    requireUserCredentials?: boolean;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
};
export type DuckdbMotherduckCredentials = Omit<
    CreateDuckdbMotherduckCredentials,
    SensitiveCredentialsFieldNames
>;

export type CreateDuckdbEmbeddedCredentials = {
    type: WarehouseTypes.DUCKDB;
    connectionType: DuckdbConnectionType.EMBEDDED;
    dataset: string;
    requireUserCredentials?: boolean;
    dataTimezone?: string;
    startOfWeek?: number;
    schema?: string;
};
export type DuckdbEmbeddedCredentials = CreateDuckdbEmbeddedCredentials;


export type DuckdbAnalyticsCredentials = {
    type: WarehouseTypes.DUCKDB;
    connectionType: DuckdbConnectionType.ANALYTICS;
    database: 'memory';
    schema: 'main';
    requireUserCredentials?: false;
    dataTimezone?: string;
    startOfWeek?: number;
};

export enum DucklakeCatalogType {
    POSTGRES = 'postgres',
    SQLITE = 'sqlite',
    DUCKDB = 'duckdb',
}

export enum DucklakeDataPathType {
    S3 = 's3',
    GCS = 'gcs',
    AZURE = 'azure',
    LOCAL = 'local',
}

export type CreateDucklakeCatalogPostgres = {
    type: DucklakeCatalogType.POSTGRES;
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
};
export type DucklakeCatalogPostgres = Omit<
    CreateDucklakeCatalogPostgres,
    'user' | 'password'
>;

export type CreateDucklakeCatalogSqlite = {
    type: DucklakeCatalogType.SQLITE;
    path: string;
};
export type DucklakeCatalogSqlite = CreateDucklakeCatalogSqlite;

export type CreateDucklakeCatalogDuckdb = {
    type: DucklakeCatalogType.DUCKDB;
    path: string;
};
export type DucklakeCatalogDuckdb = CreateDucklakeCatalogDuckdb;

export type CreateDucklakeCatalog =
    | CreateDucklakeCatalogPostgres
    | CreateDucklakeCatalogSqlite
    | CreateDucklakeCatalogDuckdb;

export type DucklakeCatalog =
    | DucklakeCatalogPostgres
    | DucklakeCatalogSqlite
    | DucklakeCatalogDuckdb;

export type CreateDucklakeDataPathS3 = {
    type: DucklakeDataPathType.S3;
    url: string;
    endpoint?: string;
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    forcePathStyle?: boolean;
    useSsl?: boolean;
};
export type DucklakeDataPathS3 = Omit<
    CreateDucklakeDataPathS3,
    'accessKeyId' | 'secretAccessKey'
>;

export type CreateDucklakeDataPathGcs = {
    type: DucklakeDataPathType.GCS;
    url: string;
    hmacKeyId?: string;
    hmacSecret?: string;
};
export type DucklakeDataPathGcs = Omit<
    CreateDucklakeDataPathGcs,
    'hmacKeyId' | 'hmacSecret'
>;

export type CreateDucklakeDataPathAzure = {
    type: DucklakeDataPathType.AZURE;
    url: string;
    connectionString?: string;
    accountName?: string;
    accountKey?: string;
};
export type DucklakeDataPathAzure = Omit<
    CreateDucklakeDataPathAzure,
    'connectionString' | 'accountKey'
>;

export type CreateDucklakeDataPathLocal = {
    type: DucklakeDataPathType.LOCAL;
    path: string;
};
export type DucklakeDataPathLocal = CreateDucklakeDataPathLocal;

export type CreateDucklakeDataPath =
    | CreateDucklakeDataPathS3
    | CreateDucklakeDataPathGcs
    | CreateDucklakeDataPathAzure
    | CreateDucklakeDataPathLocal;

export type DucklakeDataPath =
    | DucklakeDataPathS3
    | DucklakeDataPathGcs
    | DucklakeDataPathAzure
    | DucklakeDataPathLocal;

export type CreateDuckdbDucklakeCredentials = {
    type: WarehouseTypes.DUCKDB;
    connectionType: DuckdbConnectionType.DUCKLAKE;
    catalog: CreateDucklakeCatalog;
    dataPath: CreateDucklakeDataPath;
    schema: string;
    catalogAlias?: string;
    threads?: number;
    requireUserCredentials?: boolean;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
};

export type DuckdbDucklakeCredentials = Omit<
    CreateDuckdbDucklakeCredentials,
    'catalog' | 'dataPath'
> & {
    catalog: DucklakeCatalog;
    dataPath: DucklakeDataPath;
};

export type CreateDuckdbCredentials =
    | CreateDuckdbMotherduckCredentials
    | CreateDuckdbDucklakeCredentials
    | CreateDuckdbEmbeddedCredentials
    | DuckdbAnalyticsCredentials;

export type DuckdbCredentials =
    | DuckdbMotherduckCredentials
    | DuckdbDucklakeCredentials
    | DuckdbEmbeddedCredentials
    | DuckdbAnalyticsCredentials;





export const normalizeWarehouseCredentials = <
    T extends CreateWarehouseCredentials,
>(
    credentials: T,
): T => {
    if (
        credentials.type === WarehouseTypes.DUCKDB &&
        (credentials as { connectionType?: DuckdbConnectionType })
            .connectionType === undefined
    ) {
        return {
            ...credentials,
            connectionType: DuckdbConnectionType.MOTHERDUCK,
        };
    }

    if (credentials.type === WarehouseTypes.SNOWFLAKE) {
        const { timeoutSeconds } = credentials as {
            timeoutSeconds?: number | string | null;
        };
        if (timeoutSeconds === '' || timeoutSeconds === null) {
            return { ...credentials, timeoutSeconds: undefined };
        }
    }

    return credentials;
};






export const stripDucklakeNestedSensitive = (
    credentials: CreateDuckdbDucklakeCredentials,
): DuckdbDucklakeCredentials => {
    const stripCatalog = (catalog: CreateDucklakeCatalog): DucklakeCatalog => {
        switch (catalog.type) {
            case DucklakeCatalogType.POSTGRES: {
                const { user, password, ...rest } = catalog;
                return rest;
            }
            case DucklakeCatalogType.SQLITE:
            case DucklakeCatalogType.DUCKDB:
                return catalog;
            default:
                return catalog;
        }
    };
    const stripDataPath = (
        dataPath: CreateDucklakeDataPath,
    ): DucklakeDataPath => {
        switch (dataPath.type) {
            case DucklakeDataPathType.S3: {
                const { accessKeyId, secretAccessKey, ...rest } = dataPath;
                return rest;
            }
            case DucklakeDataPathType.GCS: {
                const { hmacKeyId, hmacSecret, ...rest } = dataPath;
                return rest;
            }
            case DucklakeDataPathType.AZURE: {
                const { connectionString, accountKey, ...rest } = dataPath;
                return rest;
            }
            case DucklakeDataPathType.LOCAL:
                return dataPath;
            default:
                return dataPath;
        }
    };
    return {
        ...credentials,
        catalog: stripCatalog(credentials.catalog),
        dataPath: stripDataPath(credentials.dataPath),
    };
};

export enum RedshiftAuthenticationType {
    PASSWORD = 'password',
    IAM = 'iam',
    IAM_BROWSER = 'iam_browser',
}

export type CreateRedshiftCredentials = SshTunnelConfiguration & {
    type: WarehouseTypes.REDSHIFT;
    host: string;
    user: string;



    password?: string;
    requireUserCredentials?: boolean;
    port: number;
    dbname: string;
    schema: string;
    threads?: number;
    keepalivesIdle?: number;
    sslmode?: string;
    ra3Node?: boolean;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
    timeoutSeconds?: number;

    authenticationType?: RedshiftAuthenticationType;
    region?: string;


    isServerless?: boolean;
    clusterIdentifier?: string;
    workgroupName?: string;
    autoCreate?: boolean;
    dbGroups?: string[];

    accessKeyId?: string;
    secretAccessKey?: string;
    sessionToken?: string;
    assumeRoleArn?: string;
    assumeRoleExternalId?: string;
    awsSsoStartUrl?: string;
    awsSsoRegion?: string;
    awsSsoAccountId?: string;
    awsSsoRoleName?: string;
};
export type RedshiftCredentials = Omit<
    CreateRedshiftCredentials,
    SensitiveCredentialsFieldNames
>;


export enum SnowflakeAuthenticationType {
    PASSWORD = 'password',
    PRIVATE_KEY = 'private_key',
    SSO = 'sso',
    EXTERNAL_BROWSER = 'external_browser',

    OAUTH_AUTHORIZATION_CODE = 'oauth_authorization_code',
    NONE = 'none',
}

export type CreateSnowflakeCredentials = {
    type: WarehouseTypes.SNOWFLAKE;
    account: string;
    user: string;
    password?: string;
    requireUserCredentials?: boolean;
    privateKey?: string;
    privateKeyPass?: string;
    authenticationType?: SnowflakeAuthenticationType;
    refreshToken?: string;
    token?: string;
    role?: string;
    database: string;
    warehouse: string;
    schema: string;
    threads?: number;
    clientSessionKeepAlive?: boolean;
    queryTag?: string;
    accessUrl?: string;
    startOfWeek?: WeekDay | null;
    dataTimezone?: string;
    quotedIdentifiersIgnoreCase?: boolean;
    disableTimestampConversion?: boolean;
    timeoutSeconds?: number;
    override?: boolean;
    organizationWarehouseCredentialsUuid?: string;
};
export type SnowflakeCredentials = Omit<
    CreateSnowflakeCredentials,
    SensitiveCredentialsFieldNames
>;
export type CreateWarehouseCredentials =
    | CreateRedshiftCredentials
    | CreateBigqueryCredentials
    | CreatePostgresCredentials
    | CreateSnowflakeCredentials
    | CreateDatabricksCredentials
    | CreateTrinoCredentials
    | CreateClickhouseCredentials
    | CreateAthenaCredentials
    | CreateDuckdbCredentials;


type WithOptionalSecrets<T> = Omit<T, SensitiveCredentialsFieldNames> &
    Partial<T>;
export type CreateWarehouseCredentialsWithOptionalSecrets =
    | WithOptionalSecrets<CreateRedshiftCredentials>
    | WithOptionalSecrets<CreateBigqueryCredentials>
    | WithOptionalSecrets<CreatePostgresCredentials>
    | WithOptionalSecrets<CreateSnowflakeCredentials>
    | WithOptionalSecrets<CreateDatabricksCredentials>
    | WithOptionalSecrets<CreateTrinoCredentials>
    | WithOptionalSecrets<CreateClickhouseCredentials>
    | WithOptionalSecrets<CreateAthenaCredentials>
    | WithOptionalSecrets<CreateDuckdbMotherduckCredentials>
    | WithOptionalSecrets<CreateDuckdbDucklakeCredentials>
    | WithOptionalSecrets<CreateDuckdbEmbeddedCredentials>
    | WithOptionalSecrets<DuckdbAnalyticsCredentials>;

const isSensitiveCredentialsFieldName = (
    key: string,
): key is SensitiveCredentialsFieldNames =>
    (sensitiveCredentialsFieldNames as readonly string[]).includes(key);



export const omitEmptySecrets = (
    credentials: CreateWarehouseCredentials,
): CreateWarehouseCredentialsWithOptionalSecrets =>
    Object.fromEntries(
        Object.entries(credentials).filter(
            ([key, value]) =>
                !(isSensitiveCredentialsFieldName(key) && value === ''),
        ),
    ) as CreateWarehouseCredentialsWithOptionalSecrets;

export const isMissingBigqueryKeyfile = (
    credentials: CreateWarehouseCredentialsWithOptionalSecrets,
): boolean =>
    credentials.type === WarehouseTypes.BIGQUERY &&
    (credentials.authenticationType === undefined ||
        credentials.authenticationType ===
            BigqueryAuthenticationType.PRIVATE_KEY) &&
    !credentials.keyfileContents;





export const fillOmittedSecrets = (
    credentials: CreateWarehouseCredentialsWithOptionalSecrets,
): CreateWarehouseCredentials => {
    switch (credentials.type) {
        case WarehouseTypes.REDSHIFT:
        case WarehouseTypes.SNOWFLAKE:
            return { ...credentials, user: credentials.user ?? '' };
        case WarehouseTypes.POSTGRES:
        case WarehouseTypes.TRINO:
        case WarehouseTypes.CLICKHOUSE:
            return {
                ...credentials,
                user: credentials.user ?? '',
                password: credentials.password ?? '',
            };
        case WarehouseTypes.BIGQUERY:
            return {
                ...credentials,
                keyfileContents: credentials.keyfileContents ?? {},
            };
        case WarehouseTypes.DATABRICKS:
        case WarehouseTypes.ATHENA:
            return credentials;
        case WarehouseTypes.DUCKDB:
            switch (credentials.connectionType) {
                case DuckdbConnectionType.MOTHERDUCK:
                    return { ...credentials, token: credentials.token ?? '' };
                case DuckdbConnectionType.DUCKLAKE:
                case DuckdbConnectionType.EMBEDDED:
                case DuckdbConnectionType.ANALYTICS:
                    return credentials;
                default:
                    return assertUnreachable(
                        credentials,
                        'Unknown DuckDB connection type',
                    );
            }
        default:
            return assertUnreachable(credentials, 'Unknown warehouse type');
    }
};

export type WarehouseCredentials =
    | SnowflakeCredentials
    | RedshiftCredentials
    | PostgresCredentials
    | BigqueryCredentials
    | DatabricksCredentials
    | TrinoCredentials
    | ClickhouseCredentials
    | AthenaCredentials
    | DuckdbCredentials;




export const getColumnTimezone = (
    credentials: CreateWarehouseCredentials | WarehouseCredentials,
): string => {
    if (
        credentials.type === WarehouseTypes.SNOWFLAKE &&
        !credentials.disableTimestampConversion
    ) {
        return 'UTC';
    }
    return credentials.dataTimezone ?? 'UTC';
};

export type CreatePostgresLikeCredentials =
    | CreateRedshiftCredentials
    | CreatePostgresCredentials;

export const maybeOverrideWarehouseConnection = <
    T extends WarehouseCredentials,
>(
    connection: T,
    overrides: { schema?: string },
): T => {
    const isBigquery = connection.type === WarehouseTypes.BIGQUERY;
    const overridesSchema = isBigquery
        ? { dataset: overrides.schema }
        : { schema: overrides.schema };
    return {
        ...connection,
        ...(overrides.schema ? overridesSchema : undefined),
    };
};








export const mergeWarehouseCredentials = <T extends CreateWarehouseCredentials>(
    baseCredentials: T,
    newCredentials: T,
): T => {

    if (baseCredentials.type !== newCredentials.type) {
        // eslint-disable-next-line no-console
        console.info(
            `Skipping merge of warehouse credentials due to differing types: ${baseCredentials.type} and ${newCredentials.type}`,
        );
        return newCredentials;
    }



    if (
        baseCredentials.type === WarehouseTypes.SNOWFLAKE &&
        newCredentials.type === WarehouseTypes.SNOWFLAKE &&
        baseCredentials.warehouse.toLowerCase().trim() !==
            newCredentials.warehouse.toLowerCase().trim()
    ) {
        // eslint-disable-next-line no-console
        console.info(
            `Skipping merge of Snowflake credentials due to differing warehouse names: ${baseCredentials.warehouse} and ${newCredentials.warehouse}`,
        );
        return newCredentials;
    }





    const keysToExclude = [
        ...sensitiveCredentialsFieldNames,
        'authenticationType',
        'assumeRoleArn',
        'assumeRoleExternalId',
    ];
    const filteredBaseCredentials = Object.fromEntries(
        Object.entries(baseCredentials).filter(
            ([key]) =>
                !keysToExclude.includes(key as SensitiveCredentialsFieldNames),
        ),
    );


    const merged = {
        ...filteredBaseCredentials,
        ...newCredentials,

        requireUserCredentials:
            baseCredentials.requireUserCredentials ||
            newCredentials.requireUserCredentials,
    };

    return merged as T;
};

export interface DbtProjectConfigBase {
    type: DbtProjectType;
}

export type DbtProjectEnvironmentVariable = {
    key: string;
    value: string;
};

export const LIGHTDASH_DBT_PROFILE_ENV_VAR_PREFIX =
    'LIGHTDASH_DBT_PROFILE_VAR_';

const DBT_ENVIRONMENT_VARIABLE_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;



const BLOCKED_DBT_ENVIRONMENT_VARIABLE_KEYS = new Set([
    'BASH_ENV',
    'BROWSER',
    'CLASSPATH',
    'DBT_PACKAGES_INSTALL_PATH',
    'DBT_PROFILES_DIR',
    'DBT_PROJECT_DIR',
    'DBT_TARGET_PATH',
    'EDITOR',
    'GCONV_PATH',
    'HOME',
    'IFS',
    'JAVA_TOOL_OPTIONS',
    'JDK_JAVA_OPTIONS',
    '_JAVA_OPTIONS',
    'LD_AUDIT',
    'LD_LIBRARY_PATH',
    'LD_PRELOAD',
    'LOCPATH',
    'PAGER',
    'PATH',
    'PERL5LIB',
    'PERL5OPT',
    'PERLLIB',
    'RUBYLIB',
    'RUBYOPT',
    'SHELL',
    'SHELLOPTS',
    'TEMP',
    'TMP',
    'TMPDIR',
    'VIRTUAL_ENV',
    'VISUAL',
]);

const BLOCKED_DBT_ENVIRONMENT_VARIABLE_KEY_PREFIXES = [
    'BASH_FUNC_',
    'DYLD_',
    'GIT_',
    'NODE_',
    'PIP_',
    'PYTHON',
    'SSH_',
    'XDG_',
];

export const getDbtEnvironmentVariableKeyError = (
    key: string,
    options: {
        allowLightdashProfileEnvironmentVariables?: boolean;
    } = {},
): string | undefined => {
    if (key.length === 0) {
        return undefined;
    }

    if (!DBT_ENVIRONMENT_VARIABLE_KEY_REGEX.test(key)) {
        return `Environment variable "${key}" must contain only letters, numbers, and underscores, and cannot start with a number`;
    }

    if (
        !options.allowLightdashProfileEnvironmentVariables &&
        key.startsWith(LIGHTDASH_DBT_PROFILE_ENV_VAR_PREFIX)
    ) {
        return `Environment variable "${key}" is reserved for Lightdash`;
    }

    if (
        BLOCKED_DBT_ENVIRONMENT_VARIABLE_KEYS.has(key) ||
        BLOCKED_DBT_ENVIRONMENT_VARIABLE_KEY_PREFIXES.some((prefix) =>
            key.startsWith(prefix),
        )
    ) {
        return `Environment variable "${key}" cannot be used because it can change how dbt or its child processes execute`;
    }

    return undefined;
};

export const isSafeDbtEnvironmentVariableKey = (
    key: string,
    options: {
        allowLightdashProfileEnvironmentVariables?: boolean;
    } = {},
): boolean => getDbtEnvironmentVariableKeyError(key, options) === undefined;

export const getInvalidDbtEnvironmentVariableKeys = (
    environment: DbtProjectEnvironmentVariable[] | undefined,
): string[] =>
    (environment ?? [])
        .map(({ key }) => key)
        .filter((key) => getDbtEnvironmentVariableKeyError(key) !== undefined);

export type SafeDbtEnvironmentVariables = {
    environment: Record<string, string>;
    blockedKeys: string[];
};



export const buildSafeDbtEnvironmentVariables = (
    environment: DbtProjectEnvironmentVariable[] | undefined,
): SafeDbtEnvironmentVariables => {
    const safeEnvironment: Record<string, string> = {};
    const blockedKeys: string[] = [];

    (environment ?? []).forEach(({ key, value }) => {
        if (key.length === 0) {
            return;
        }
        if (isSafeDbtEnvironmentVariableKey(key)) {
            safeEnvironment[key] = value;
        } else {
            blockedKeys.push(key);
        }
    });

    return { environment: safeEnvironment, blockedKeys };
};

export enum SupportedDbtVersions {
    V1_4 = 'v1.4',
    V1_5 = 'v1.5',
    V1_6 = 'v1.6',
    V1_7 = 'v1.7',
    V1_8 = 'v1.8',
    V1_9 = 'v1.9',
    V1_10 = 'v1.10',
    V1_11 = 'v1.11',
    V1_12 = 'v1.12',
}


export enum DbtVersionOptionLatest {
    LATEST = 'latest',
}

export function isDbtVersion110OrHigher(
    version: SupportedDbtVersions | undefined,
): boolean {
    if (!version) {
        return false;
    }

    const versions = Object.values(SupportedDbtVersions);
    const v110Index = versions.indexOf(SupportedDbtVersions.V1_10);
    const currentIndex = versions.indexOf(version);


    return currentIndex >= v110Index;
}

export type DbtVersionOption = SupportedDbtVersions | DbtVersionOptionLatest;

const dbtWarehousesExcept = (
    ...unsupported: WarehouseTypes[]
): WarehouseTypes[] =>
    Object.values(WarehouseTypes).filter((w) => !unsupported.includes(w));












export const DBT_VERSION_SUPPORTED_WAREHOUSES: Record<
    SupportedDbtVersions,
    WarehouseTypes[]
> = {
    [SupportedDbtVersions.V1_4]: dbtWarehousesExcept(
        WarehouseTypes.ATHENA,
        WarehouseTypes.DUCKDB,
    ),
    [SupportedDbtVersions.V1_5]: dbtWarehousesExcept(
        WarehouseTypes.ATHENA,
        WarehouseTypes.DUCKDB,
    ),
    [SupportedDbtVersions.V1_6]: dbtWarehousesExcept(
        WarehouseTypes.ATHENA,
        WarehouseTypes.DUCKDB,
    ),
    [SupportedDbtVersions.V1_7]: dbtWarehousesExcept(
        WarehouseTypes.ATHENA,
        WarehouseTypes.DUCKDB,
    ),
    [SupportedDbtVersions.V1_8]: dbtWarehousesExcept(WarehouseTypes.ATHENA),
    [SupportedDbtVersions.V1_9]: dbtWarehousesExcept(),
    [SupportedDbtVersions.V1_10]: dbtWarehousesExcept(),
    [SupportedDbtVersions.V1_11]: dbtWarehousesExcept(),
    [SupportedDbtVersions.V1_12]: dbtWarehousesExcept(),
};

export const getDbtVersionSupportedWarehouses = (
    version: SupportedDbtVersions,
): WarehouseTypes[] => DBT_VERSION_SUPPORTED_WAREHOUSES[version];

export const isWarehouseSupportedByDbtVersion = (
    version: SupportedDbtVersions,
    warehouseType: WarehouseTypes,
): boolean => DBT_VERSION_SUPPORTED_WAREHOUSES[version].includes(warehouseType);

export const LATEST_SUPPORTED_DBT_VERSION: SupportedDbtVersions =
    SupportedDbtVersions.V1_12;

export const getLatestSupportDbtVersion = (): SupportedDbtVersions =>
    LATEST_SUPPORTED_DBT_VERSION;

export const resolveDbtVersion = (
    option: DbtVersionOption,
): SupportedDbtVersions =>
    option === DbtVersionOptionLatest.LATEST
        ? getLatestSupportDbtVersion()
        : option;

export const DefaultSupportedDbtVersion = DbtVersionOptionLatest.LATEST;

export interface DbtProjectCompilerBase extends DbtProjectConfigBase {
    target?: string;
    environment?: DbtProjectEnvironmentVariable[];
    selector?: string;
}

export interface DbtNoneProjectConfig extends DbtProjectCompilerBase {
    type: DbtProjectType.NONE;

    hideRefreshButton?: boolean;
}

export interface DbtManifestProjectConfig extends DbtProjectConfigBase {
    type: DbtProjectType.MANIFEST;
    manifest: string;
    hideRefreshButton: boolean;
}

export interface DbtLocalProjectConfig extends DbtProjectCompilerBase {
    type: DbtProjectType.DBT;
    profiles_dir?: string;
    project_dir?: string;
}

export interface DbtCloudIDEProjectConfig extends DbtProjectConfigBase {
    type: DbtProjectType.DBT_CLOUD_IDE;
    api_key: string;
    environment_id: string;
    discovery_api_endpoint?: string;
    tags?: string[];
    webhook_hmac_secret?: string;
}

export interface DbtGithubProjectConfig extends DbtProjectCompilerBase {
    type: DbtProjectType.GITHUB;

    semanticLayer?: 'dbt' | 'lightdash';
    authorization_method: 'personal_access_token' | 'installation_id';
    personal_access_token?: string;
    installation_id?: string;
    repository: string;
    branch: string;
    project_sub_path: string;
    host_domain?: string;
}

export interface DbtGitlabProjectConfig extends DbtProjectCompilerBase {
    type: DbtProjectType.GITLAB;
    personal_access_token: string;
    repository: string;
    branch: string;
    project_sub_path: string;
    host_domain?: string;
}

export interface DbtBitBucketProjectConfig extends DbtProjectCompilerBase {
    type: DbtProjectType.BITBUCKET;
    semanticLayer?: 'dbt' | 'lightdash';
    username: string;
    personal_access_token: string;
    repository: string;
    branch: string;
    project_sub_path: string;
    host_domain?: string;
}

export interface DbtAzureDevOpsProjectConfig extends DbtProjectCompilerBase {
    type: DbtProjectType.AZURE_DEVOPS;
    personal_access_token: string;
    organization: string;
    project: string;
    repository: string;
    branch: string;
    project_sub_path: string;
}

export type DbtProjectConfig =
    | DbtLocalProjectConfig
    | DbtCloudIDEProjectConfig
    | DbtGithubProjectConfig
    | DbtBitBucketProjectConfig
    | DbtGitlabProjectConfig
    | DbtAzureDevOpsProjectConfig
    | DbtNoneProjectConfig
    | DbtManifestProjectConfig;







export type WarehouseLocation = {
    database: string | null;
    schema: string | null;
};

















export type ProjectDbtSource = {
    projectDbtSourceUuid: string;
    projectUuid: string;
    name: string;
    isPrimary: boolean;
    precedence: number;
    dbtConnection: DbtProjectConfig | null;
    warehouseLocation: WarehouseLocation;
    hasCredentialError: boolean;
    createdAt: Date;
    updatedAt: Date;
};

export const DEFAULT_PROJECT_DBT_SOURCE_NAME = 'dbt_project';
export const PROJECT_DBT_SOURCE_NAME_PATTERN = /^[a-zA-Z0-9_]+$/;
export const PROJECT_DBT_SOURCE_NAME_MAX_LENGTH = 64;

export const validateProjectDbtSourceName = (name: string): string | null => {
    if (!name) return 'Name is required';
    if (!PROJECT_DBT_SOURCE_NAME_PATTERN.test(name)) {
        return 'Use only letters, numbers, and underscores';
    }
    if (name.length > PROJECT_DBT_SOURCE_NAME_MAX_LENGTH) {
        return `Name must be ${PROJECT_DBT_SOURCE_NAME_MAX_LENGTH} characters or fewer`;
    }
    if (name.includes('__')) return 'Name cannot contain "__"';
    return null;
};

export type CreateProjectDbtSource = {
    name: string;
    isPrimary: boolean;
    precedence: number;
    dbtConnection: DbtProjectConfig | null;
    warehouseLocation: WarehouseLocation;
};

export type UpdateProjectDbtSource = {
    name?: string;
    precedence?: number;
    dbtConnection?: DbtProjectConfig | null;
    warehouseLocation?: WarehouseLocation;
};















export type ProjectDbtSourceSummary = {
    projectDbtSourceUuid: string;
    name: string;
    isPrimary: boolean;
    precedence: number;
    type: DbtProjectType | null;
    repository: string | null;
    branch: string | null;
    projectSubPath: string | null;
    warehouseLocation: WarehouseLocation;
    hasCredentialError: boolean;
};

export type ApiCreateProjectDbtSource = {
    name: string;
    dbtConnection: DbtProjectConfig;
    warehouseLocation?: WarehouseLocation;
};

export type ApiProjectDbtSourcesResponse = {
    status: 'ok';
    results: ProjectDbtSourceSummary[];
};

export type ApiProjectDbtSourceResponse = {
    status: 'ok';
    results: ProjectDbtSourceSummary;
};






export type ProjectDbtSourceWithConnection = ProjectDbtSourceSummary & {
    dbtConnection: DbtProjectConfig | null;
};

export type ApiProjectDbtSourceWithConnectionResponse = {
    status: 'ok';
    results: ProjectDbtSourceWithConnection;
};

export type ApiUpdateProjectDbtSource = {
    name?: string;
    dbtConnection?: DbtProjectConfig;
    warehouseLocation?: WarehouseLocation;
};

export const isGitProjectType = (
    connection: DbtProjectConfig,
): connection is
    | DbtGithubProjectConfig
    | DbtBitBucketProjectConfig
    | DbtGitlabProjectConfig =>
    [
        DbtProjectType.GITHUB,
        DbtProjectType.GITLAB,
        DbtProjectType.BITBUCKET,
    ].includes(connection.type);

const isRemoteType = (
    connection: DbtProjectConfig,
): connection is DbtLocalProjectConfig | DbtCloudIDEProjectConfig =>
    [DbtProjectType.DBT, DbtProjectType.DBT_CLOUD_IDE].includes(
        connection.type,
    );

export const maybeOverrideDbtConnection = <T extends DbtProjectConfig>(
    connection: T,
    overrides: {
        branch?: string;
        environment?: DbtProjectEnvironmentVariable[];
        manifest?: string;
    },
): T => {

    if (overrides.manifest) {
        return {
            type: DbtProjectType.MANIFEST,
            manifest: overrides.manifest,
            hideRefreshButton: true,
        } as T;
    }

    return {
        ...connection,
        ...(isGitProjectType(connection) && overrides.branch
            ? { branch: overrides.branch }
            : undefined),
        ...(!isRemoteType(connection) &&
        overrides.environment &&
        overrides.environment.length > 0
            ? { environment: overrides.environment }
            : undefined),
    };
};

export type Project = {
    organizationUuid: string;
    projectUuid: string;
    slug?: string;
    name: string;
    type: ProjectType;
    dbtConnection: DbtProjectConfig;
    warehouseConnection?: WarehouseCredentials;
    pinnedListUuid?: string;
    upstreamProjectUuid?: string;
    dbtVersion: DbtVersionOption;
    schedulerTimezone: string;
    queryTimezone: string | null;
    useProjectTimezoneInFilters: boolean;
    schedulerFailureNotifyRecipients: boolean;
    schedulerFailureIncludeContact: boolean;
    schedulerFailureContactOverride: string | null;
    createdByUserUuid: string | null;
    organizationWarehouseCredentialsUuid?: string;
    hasDefaultUserSpaces: boolean;
    projectDefaults?: ProjectDefaults;
    colorPaletteUuid: string | null;
    expiresAt: Date | null;
    provisioningSource?: string | null;
    agentSqlScope: AgentSqlScope | null;
};

export type ProjectSummary = Pick<
    Project,
    | 'name'
    | 'projectUuid'
    | 'slug'
    | 'organizationUuid'
    | 'type'
    | 'upstreamProjectUuid'
    | 'createdByUserUuid'
    | 'provisioningSource'
>;

export type ApiProjectResponse = {
    status: 'ok';
    results: Project;
};

export type EnsurePlaygroundProjectResults = {
    projectUuid: string;
    created: boolean;
};


export type EnableLearnResults = {
    projectUuid: string;
    created: boolean;
};

export type ApiEnableLearnResponse = {
    status: 'ok';
    results: EnableLearnResults;
};







export type LearnAccess = {
    scopes: string[];
};

export type ApiLearnAccessResponse = {
    status: 'ok';
    results: LearnAccess;
};

export const playgroundProjectTriggers = [
    'invite_expert',
    'agent_onboarding_wait',
    'get_started',
] as const;

export type PlaygroundProjectTrigger =
    (typeof playgroundProjectTriggers)[number];

export type EnsurePlaygroundProjectRequest = {
    trigger?: PlaygroundProjectTrigger;
};


export type CreateTrainingPreviewResults = {
    projectUuid: string;
    expiresAt: Date | null;
};

export type ApiCreateTrainingPreviewResponse = {
    status: 'ok';
    results: CreateTrainingPreviewResults;
};

export type ApiEnsurePlaygroundProjectResponse = {
    status: 'ok';
    results: EnsurePlaygroundProjectResults;
};

export type UpdateProjectDetails = Partial<Pick<Project, 'name'>>;

export type ApiGetProjectGroupAccesses = {
    status: 'ok';
    results: ProjectGroupAccess[];
};

export type IdContentMapping = {
    id: number | string;
    newId: number | string;
};

export type PreviewContentMapping = {
    charts: IdContentMapping[];
    chartVersions: IdContentMapping[];
    spaces: IdContentMapping[];
    dashboards: IdContentMapping[];
    dashboardVersions: IdContentMapping[];
    savedSql: IdContentMapping[];
    savedSqlVersions: IdContentMapping[];
    aiAgents: IdContentMapping[];
};

export type UpdateSchedulerSettings = {
    schedulerTimezone?: string;
    schedulerFailureNotifyRecipients?: boolean;
    schedulerFailureIncludeContact?: boolean;
    schedulerFailureContactOverride?: string | null;
};

export type UpdateQueryTimezoneSettings = {
    queryTimezone?: string | null;
    useProjectTimezoneInFilters?: boolean;
};














export type AgentSqlScope = {

    schemas: string[];

    catalogs?: string[];








    deniedSchemas?: string[];

    deniedCatalogs?: string[];
};

export type UpdateAgentSqlScope = {
    agentSqlScope: AgentSqlScope | null;
};
