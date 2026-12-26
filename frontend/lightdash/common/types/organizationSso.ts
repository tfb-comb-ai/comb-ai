// @ts-nocheck
export enum OrganizationSsoProvider {
    AZUREAD = 'azuread',
    OKTA = 'okta',
    GENERIC_OIDC = 'oidc',
    ONELOGIN = 'oneLogin',
    GOOGLE = 'google',
}

export const isOrganizationSsoProvider = (
    value: string,
): value is OrganizationSsoProvider =>
    Object.values(OrganizationSsoProvider).includes(
        value as OrganizationSsoProvider,
    );

export type AzureAdSsoConfig = {
    oauth2ClientId: string;
    oauth2ClientSecret: string;
    oauth2TenantId: string;
};

export type OktaSsoConfig = {
    oauth2Issuer: string;
    oktaDomain: string;
    oauth2ClientId: string;
    oauth2ClientSecret: string;

    authorizationServerId: string | null;

    extraScopes: string | null;
};





export type OrganizationSsoMethodFlags = {

    enabled: boolean;




    overrideEmailDomains: boolean;

    emailDomains: string[];





    allowPassword: boolean;
};

export type AzureAdSsoConfigSummary = Pick<
    AzureAdSsoConfig,
    'oauth2ClientId' | 'oauth2TenantId'
> &
    OrganizationSsoMethodFlags & {
        hasClientSecret: boolean;
    };

export type UpsertAzureAdSsoConfig = {
    oauth2ClientId: string;



    oauth2ClientSecret?: string;
    oauth2TenantId: string;
} & Partial<OrganizationSsoMethodFlags>;

export type ApiAzureAdSsoConfigResponse = {
    status: 'ok';
    results: AzureAdSsoConfigSummary | null;
};

export type ApiUpsertAzureAdSsoConfigResponse = {
    status: 'ok';
    results: AzureAdSsoConfigSummary;
};

export type OktaSsoConfigSummary = Pick<
    OktaSsoConfig,
    | 'oauth2Issuer'
    | 'oktaDomain'
    | 'oauth2ClientId'
    | 'authorizationServerId'
    | 'extraScopes'
> &
    OrganizationSsoMethodFlags & {
        hasClientSecret: boolean;
    };

export type UpsertOktaSsoConfig = {
    oauth2Issuer: string;
    oktaDomain: string;
    oauth2ClientId: string;



    oauth2ClientSecret?: string;
    authorizationServerId?: string | null;
    extraScopes?: string | null;
} & Partial<OrganizationSsoMethodFlags>;

export type ApiOktaSsoConfigResponse = {
    status: 'ok';
    results: OktaSsoConfigSummary | null;
};

export type ApiUpsertOktaSsoConfigResponse = {
    status: 'ok';
    results: OktaSsoConfigSummary;
};

export type GenericOidcSsoConfig = {
    clientId: string;
    clientSecret: string;

    metadataDocumentEndpoint: string;

    scopes: string | null;
};

export type GenericOidcSsoConfigSummary = Pick<
    GenericOidcSsoConfig,
    'clientId' | 'metadataDocumentEndpoint' | 'scopes'
> &
    OrganizationSsoMethodFlags & {
        hasClientSecret: boolean;
    };

export type UpsertGenericOidcSsoConfig = {
    clientId: string;



    clientSecret?: string;
    metadataDocumentEndpoint: string;
    scopes?: string | null;
} & Partial<OrganizationSsoMethodFlags>;

export type ApiGenericOidcSsoConfigResponse = {
    status: 'ok';
    results: GenericOidcSsoConfigSummary | null;
};

export type ApiUpsertGenericOidcSsoConfigResponse = {
    status: 'ok';
    results: GenericOidcSsoConfigSummary;
};

export type OneLoginSsoConfig = {
    oauth2Issuer: string;
    oauth2ClientId: string;
    oauth2ClientSecret: string;
};

export type OneLoginSsoConfigSummary = Pick<
    OneLoginSsoConfig,
    'oauth2Issuer' | 'oauth2ClientId'
> &
    OrganizationSsoMethodFlags & {
        hasClientSecret: boolean;
    };

export type UpsertOneLoginSsoConfig = {
    oauth2Issuer: string;
    oauth2ClientId: string;



    oauth2ClientSecret?: string;
} & Partial<OrganizationSsoMethodFlags>;

export type ApiOneLoginSsoConfigResponse = {
    status: 'ok';
    results: OneLoginSsoConfigSummary | null;
};

export type ApiUpsertOneLoginSsoConfigResponse = {
    status: 'ok';
    results: OneLoginSsoConfigSummary;
};










export type GoogleSsoConfig = Record<string, never>;

export type GoogleSsoConfigSummary = OrganizationSsoMethodFlags;

export type UpsertGoogleSsoConfig = Partial<OrganizationSsoMethodFlags>;

export type ApiGoogleSsoConfigResponse = {
    status: 'ok';
    results: GoogleSsoConfigSummary | null;
};

export type ApiUpsertGoogleSsoConfigResponse = {
    status: 'ok';
    results: GoogleSsoConfigSummary;
};
