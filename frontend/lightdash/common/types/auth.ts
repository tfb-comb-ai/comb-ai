// @ts-nocheck
import {
    type CreateEmbedJwt,
    type DashboardFilterInteractivityOptions,
    type ParameterInteractivityOptions,
} from '../ee';
import { ForbiddenError } from './errors';
import { type Organization } from './organization';
import {
    type AccountUser,
    type ExternalUser,
    type IntrinsicUserAttributes,
    type LightdashSessionUser,
    type LightdashUser,
    type SessionUser,
} from './user';
import { type UserAttributeValueMap } from './userAttributes';




export enum AuthTokenPrefix {
    SCIM = 'scim_',
    SERVICE_ACCOUNT = 'ldsvc_',
    PERSONAL_ACCESS_TOKEN = 'ldpat_',
    OAUTH_APP = 'ldapp_',
    OAUTH_REFRESH = 'ldref_',
}

export type AuthType = 'session' | 'pat' | 'service-account' | 'jwt' | 'oauth';

export type PersonalAccessTokenAuth = {
    type: 'pat';
    source: string;
};

export type SessionAuth = {
    type: 'session';
    source: string;
};

export type JwtAuth = {
    type: 'jwt';
    data: CreateEmbedJwt;
    source: string;
};

export type ServiceAccountAuth = {
    type: 'service-account';
    source: string;
    serviceAccountUuid: string;
    serviceAccountDescription: string;
};

export type OauthAuth = {
    type: 'oauth';
    source: string;
    token: string;
    clientId: string;
    scopes: string[];
    expiresAt?: number;
    resource?: URL;
};

export type OssEmbed = {
    projectUuid: string;
    organization: Pick<Organization, 'organizationUuid' | 'name' | 'createdAt'>;
    encodedSecret: string;
    dashboardUuids: string[];
    allowAllDashboards: boolean;
    chartUuids: string[];
    allowAllCharts: boolean;
    allowAllApps: boolean;
    appUuids: string[];
    createdAt: string;
    user: Pick<LightdashUser, 'userUuid' | 'firstName' | 'lastName'> | null;
};

export type Authentication =
    | SessionAuth
    | JwtAuth
    | ServiceAccountAuth
    | PersonalAccessTokenAuth
    | OauthAuth;

export type UserAccessControls = {
    userAttributes: UserAttributeValueMap;
    intrinsicUserAttributes: IntrinsicUserAttributes;
};




export type EmbedContent = {

    dashboardUuid?: string;

    chartUuids: string[];

    explores: string[];

    appUuid?: string;

    agentUuid?: string;

    type:
        | 'dashboard'
        | 'chart'
        | 'dataApp'
        | 'aiAgent'
        | 'metricsCatalog'
        | 'apiAccess';
};

export type EmbedAccess = {
    content: EmbedContent;

    filtering?: DashboardFilterInteractivityOptions;

    controls?: UserAccessControls;

    parameters?: ParameterInteractivityOptions;
};

export type AccountHelpers = {

    isAuthenticated: () => boolean;

    isRegisteredUser: () => boolean;

    isAnonymousUser: () => boolean;

    isSessionUser: () => boolean;

    isJwtUser: () => boolean;

    isServiceAccount: () => boolean;

    isPatUser: () => boolean;

    isOauthUser: () => boolean;
};

export type AccountOrganization = Partial<
    Pick<Organization, 'organizationUuid' | 'name' | 'createdAt'>
>;





export type AccountRequestContext = {
    ip?: string;
    userAgent?: string;
    requestId?: string;
};




export type BaseAccount = {
    organization: AccountOrganization;
    authentication: Authentication;
    user: AccountUser;
    requestContext?: AccountRequestContext;
};

type BaseAccountWithHelpers = BaseAccount & AccountHelpers;




export type SessionAccount = BaseAccountWithHelpers & {
    authentication: SessionAuth;
    user: LightdashSessionUser;
};




export type AnonymousAccount = BaseAccountWithHelpers & {
    authentication: JwtAuth;
    user: ExternalUser;
    embedWriteUser?: SessionUser;
    embedWriteContext?: {
        canUpdateDashboard: boolean;
        canUpdateSavedChart: boolean;
        canCreateSavedChart: boolean;
        canUseAiAgent: boolean;
        aiAgentErrorMessage?: string;
    };

    access: EmbedAccess;

    embed: OssEmbed;
};

export type ApiKeyAccount = BaseAccountWithHelpers & {
    authentication: PersonalAccessTokenAuth;
    user: LightdashSessionUser;
};

export type ServiceAcctAccount = BaseAccountWithHelpers & {
    authentication: ServiceAccountAuth;
    user: LightdashSessionUser;
};

export type OauthAccount = BaseAccountWithHelpers & {
    authentication: OauthAuth;
    user: LightdashSessionUser;
};

export type Account =
    | SessionAccount
    | AnonymousAccount
    | ApiKeyAccount
    | ServiceAcctAccount
    | OauthAccount;

export type RegisteredAccount = Exclude<Account, AnonymousAccount>;

export type AccountWithoutHelpers<T extends Account> = Omit<
    T,
    keyof AccountHelpers
>;

export function assertEmbeddedAuth(
    account: Account | undefined,
): asserts account is AnonymousAccount {
    if (account?.authentication.type !== 'jwt') {
        throw new ForbiddenError(
            `${account?.authentication.type} Account is not jwt auth`,
        );
    }
}

export function assertSessionAuth(
    account: Account | undefined,
): asserts account is SessionAccount {
    if (account?.authentication.type !== 'session') {
        throw new ForbiddenError(
            `${account?.authentication.type} Account is not session auth`,
        );
    }
}

export function assertRegisteredAccount(
    account: Account | undefined,
): asserts account is RegisteredAccount {
    if (!account) {
        throw new ForbiddenError('Account is required');
    }
    if (account.user.type !== 'registered') {
        throw new ForbiddenError('Account is not a registered user');
    }
}

export function isAccount(
    accountOrUser: Account | SessionUser,
): accountOrUser is Account {
    return 'authentication' in accountOrUser;
}

export function isJwtUser(account?: Account): account is AnonymousAccount {
    if (!account) return false;

    return account.isJwtUser();
}

type AccountWithOrg = Account & {
    organization: {
        organizationUuid: string;
        name: string;
        createdAt: Date;
    };
};

export function assertIsAccountWithOrg(
    account: Account,
): asserts account is AccountWithOrg {
    const { organization } = account;
    const isValidOrg =
        typeof organization.organizationUuid === 'string' &&
        typeof organization.name === 'string' &&
        organization.createdAt instanceof Date;

    if (!isValidOrg) {
        throw new ForbiddenError('Account is not part of an organization');
    }

    if (account.isSessionUser()) {
        const sessionAccount = account as SessionAccount;
        if (typeof sessionAccount.user.role !== 'string')
            throw new ForbiddenError(
                'Session user does not have a role in an organization',
            );
    }
}
