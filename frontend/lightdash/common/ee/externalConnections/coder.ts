// @ts-nocheck
import type { ContentAsCodeType } from '../../types/coder';
import type { PromotionAction } from '../../types/promotion';
import type {
    ApiKeyLocation,
    ExternalConnectionAuthType,
    ExternalConnectionMethod,
    OAuthClientAuthMethod,
} from './types';







export type ExternalConnectionAsCode = {
    contentType: ContentAsCodeType.EXTERNAL_CONNECTION;
    version: number;
    slug: string;
    name: string;
    authType: ExternalConnectionAuthType;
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
};

export type ApiExternalConnectionAsCodeListResponse = {
    status: 'ok';
    results: {
        externalConnections: ExternalConnectionAsCode[];
        missingSlugs: string[];
        total: number;
        offset: number;
    };
};







export type ApiExternalConnectionAsCodeUpsertRequest = {
    connection: ExternalConnectionAsCode;




    secret?: string;
};

export type ApiExternalConnectionAsCodeUpsertResponse = {
    status: 'ok';
    results: {
        action:
            | PromotionAction.CREATE
            | PromotionAction.UPDATE
            | PromotionAction.NO_CHANGES;
    };
};
