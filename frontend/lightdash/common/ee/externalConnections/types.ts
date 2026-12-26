// @ts-nocheck
export type ExternalConnectionAuthType =
    | 'none'
    | 'api_key'
    | 'bearer_token'
    | 'google_service_account'
    | 'oauth_client_credentials';

export type OAuthClientAuthMethod = 'basic' | 'body';



export const EXTERNAL_CONNECTION_METHODS = [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
] as const;
export type ExternalConnectionMethod =
    (typeof EXTERNAL_CONNECTION_METHODS)[number];
export type ApiKeyLocation = 'header' | 'query';



export const CUSTOM_HEADER_LIMITS = {
    maxCount: 20,
    maxNameChars: 128,
    maxValueChars: 1024,
} as const;




export const FORBIDDEN_CUSTOM_HEADER_NAMES = [
    'host',
    'content-length',
    'content-type',
    'connection',
    'transfer-encoding',
    'te',
    'trailer',
    'upgrade',
    'keep-alive',
    'expect',
    'authorization',
    'proxy-authorization',
    'proxy-connection',
    'cookie',
    'x-api-key',
    'api-key',
    'x-auth-token',
    'x-access-token',
] as const;


export type ExternalConnection = {
    externalConnectionUuid: string;
    projectUuid: string;
    organizationUuid: string;
    name: string;


    slug: string;
    type: ExternalConnectionAuthType;
    origin: string;

    allowBrowserImages?: boolean;

    allowDataAppBuilderLinking?: boolean;
    instructions: string | null;
    allowedPathPrefixes: string[];
    allowedMethods: ExternalConnectionMethod[];
    allowedContentTypes: string[];
    responseMaxBytes: number;
    requestMaxBytes: number;
    timeoutMs: number;
    rateLimitPerMinute: number | null;
    apiKeyName: string | null;
    apiKeyLocation: ApiKeyLocation | null;

    oauthScopes: string[] | null;

    oauthTokenUrl?: string | null;

    oauthClientId?: string | null;

    oauthClientAuthMethod?: OAuthClientAuthMethod | null;


    customHeaders: Record<string, string> | null;
    hasSecret: boolean;
    createdByUserUuid: string | null;
    updatedByUserUuid: string | null;
    createdAt: Date;
    updatedAt: Date;
};

export type ExternalConnectionListItem = ExternalConnection & {
    linkedDataAppCount: number;


    linkedChartTypeCount: number;
};

export type ExternalConnectionLinkedApp = {
    appUuid: string;
    name: string;
    slug: string;
    kind: 'data_app' | 'project_chart_type';
    spaceUuid: string | null;
    spaceName: string | null;
    aliases: string[];
};



export type ExternalConnectionLinkedApps = {
    items: ExternalConnectionLinkedApp[];
    total: number;
};

export type ApiListExternalConnectionLinkedAppsResponse = {
    status: 'ok';
    results: ExternalConnectionLinkedApps;
};


export type CreateExternalConnection = {
    name: string;
    type: ExternalConnectionAuthType;
    origin: string;
    allowBrowserImages?: boolean;
    allowDataAppBuilderLinking?: boolean;
    instructions?: string | null;
    allowedPathPrefixes: string[];
    allowedMethods: ExternalConnectionMethod[];
    allowedContentTypes: string[];
    responseMaxBytes?: number;
    requestMaxBytes?: number;
    timeoutMs?: number;
    rateLimitPerMinute?: number | null;
    apiKeyName?: string | null;
    apiKeyLocation?: ApiKeyLocation | null;
    oauthScopes?: string[] | null;
    oauthTokenUrl?: string | null;
    oauthClientId?: string | null;
    oauthClientAuthMethod?: OAuthClientAuthMethod | null;
    customHeaders?: Record<string, string> | null;
    secret?: string | null;
};


export type UpdateExternalConnection = Partial<CreateExternalConnection>;

export type AppExternalConnectionLink = {
    externalConnectionUuid: string;
    alias: string;
};



export type AppExternalConnectionLinked = {
    alias: string;
    connection: ExternalConnection;
};


export const EXTERNAL_CONNECTION_DEFAULTS = {
    responseMaxBytes: 1048576,
    requestMaxBytes: 262144,
    timeoutMs: 10000,
} as const;

export type ExternalFetchRequest = {
    connectionAlias: string;
    method?: ExternalConnectionMethod;
    path: string;
    query?: Record<string, string>;
    body?: unknown;
};

export type ExternalFetchResponse = {
    status: number;
    contentType: string;

    headers: Record<string, string>;
    body: unknown;
    truncated: boolean;
};

export type ApiTestExternalConnectionRequest = {
    method?: ExternalConnectionMethod;
    path: string;
    query?: Record<string, string>;
    body?: unknown;


    config?: UpdateExternalConnection;
};






export type ApiTestExternalConnectionConfigRequest = {
    method?: ExternalConnectionMethod;
    path: string;
    query?: Record<string, string>;
    body?: unknown;
    config: CreateExternalConnection;
};

export type ApiTestExternalConnectionResponse = {
    status: 'ok';
    results: ExternalFetchResponse;
};

export type ApiProposeExternalConnectionConfigRequest = {
    description: string;
};





export type ExternalConnectionConfigProposal = {
    name: string;
    origin: string;
    type: ExternalConnectionAuthType;
    allowBrowserImages: boolean;
    apiKeyName: string | null;
    apiKeyLocation: ApiKeyLocation | null;
    oauthScopes: string[] | null;
    oauthTokenUrl?: string | null;
    oauthClientId?: string | null;
    oauthClientAuthMethod?: OAuthClientAuthMethod | null;
    customHeaders: Record<string, string> | null;
    allowedMethods: ExternalConnectionMethod[];
    allowedPathPrefixes: string[];
    instructions: string | null;

    credentialGuide: string | null;
    docsUrl: string | null;

    notes: string | null;
};

export type ApiProposeExternalConnectionConfigResponse = {
    status: 'ok';
    results: ExternalConnectionConfigProposal;
};


export type ExternalConnectionSampleRequest = {
    method: ExternalConnectionMethod;
    path: string;
    query?: Record<string, string>;
    body?: unknown;
};


export type ExternalConnectionSample = {
    sampleUuid: string;
    externalConnectionUuid: string;
    label: string | null;
    request: ExternalConnectionSampleRequest;
    response: unknown;
    createdAt: Date;
};

export type ApiSaveExternalConnectionSampleRequest = {
    label?: string | null;
    request: ExternalConnectionSampleRequest;
    response: unknown;
};

export type ApiSaveExternalConnectionSampleResponse = {
    status: 'ok';
    results: ExternalConnectionSample;
};

export type ApiListExternalConnectionSamplesResponse = {
    status: 'ok';
    results: ExternalConnectionSample[];
};
