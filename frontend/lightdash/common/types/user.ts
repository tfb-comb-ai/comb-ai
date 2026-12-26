// @ts-nocheck
import { type AbilityBuilder } from '@casl/ability';
import { type MemberAbility } from '../authorization/types';
import { type AnyType } from './any';
import { type ManagedSignIn } from './managedSignIn';
import { OpenIdIdentityIssuerType } from './openIdIdentity';
import { type OrganizationMemberRole } from './organizationMemberProfile';
import { type PromotionAction } from './promotion';
import { type UserAvatarColorValue } from './userAvatars';

export type UserAsCodeRole =
    | {
          type: 'system';
          name: OrganizationMemberRole;
      }
    | {
          type: 'custom';
          name: string;
      };

export type UserAsCode = {
    version: 1;
    email: string;
    disabled: boolean;

    role: UserAsCodeRole;





    additionalRoles?: Extract<UserAsCodeRole, { type: 'custom' }>[];
};

export enum UserAsCodeLifecycleStatus {
    READY = 'ready',
    AWAITING_AUTHENTICATION = 'awaiting authentication',
}

export enum UserAsCodeInvitationStatus {
    NOT_REQUESTED = 'not requested',
    SENT = 'sent',
    SKIPPED_AUTHENTICATED = 'skipped authenticated',
    SKIPPED_DISABLED = 'skipped disabled',
    SKIPPED_VALID_INVITE = 'skipped valid invite',
}

export type ApiUserAsCodeListResponse = {
    status: 'ok';
    results: {
        users: UserAsCode[];
    };
};

export type ApiUserAsCodeUpsertResponse = {
    status: 'ok';
    results: {
        action:
            | PromotionAction.CREATE
            | PromotionAction.UPDATE
            | PromotionAction.NO_CHANGES;
        lifecycle: UserAsCodeLifecycleStatus;
        invitation: UserAsCodeInvitationStatus;
    };
};

export type AccountUser = {




    id: string;
    email: string | undefined;

    isActive: boolean;
    abilityRules: AbilityBuilder<MemberAbility>['rules'];
    ability: MemberAbility;

    type: 'registered' | 'anonymous';
};

export interface LightdashUser {
    userUuid: string;
    firstName: string;
    lastName: string;
    organizationUuid?: string;
    organizationName?: string;
    organizationCreatedAt?: Date;
    userId: number;
    role?: OrganizationMemberRole;
    roleUuid?: string;
    isTrackingAnonymized: boolean;
    isMarketingOptedIn: boolean;
    isSetupComplete: boolean;
    email: string | undefined;

    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;

    timezone: string | null;

    avatarUrl: string | null;

    avatarGradient: UserAvatarColorValue | null;

    isPending?: boolean;
}

export interface LightdashSessionUser extends AccountUser {
    type: 'registered';

    userUuid: string;

    userId: number;
    firstName: string;
    lastName: string;
    role?: OrganizationMemberRole;
    isTrackingAnonymized: boolean;
    isMarketingOptedIn: boolean;
    isSetupComplete: boolean;
    createdAt: Date;
    updatedAt: Date;
    timezone: string | null;
    avatarUrl: string | null;
    avatarGradient: UserAvatarColorValue | null;

    isPending?: boolean;

    impersonation?: ImpersonationContext;
}

export interface ExternalUser extends AccountUser {
    type: 'anonymous';
}

export type LightdashUserWithOrg = Required<LightdashUser>;

export const isUserWithOrg = (
    user: LightdashUser,
): user is LightdashUserWithOrg =>
    typeof user?.organizationUuid === 'string' &&
    typeof user?.organizationName === 'string' &&
    user?.organizationCreatedAt instanceof Date &&
    typeof user?.role === 'string';

export interface LightdashUserWithAbilityRules extends LightdashUser {
    abilityRules: AbilityBuilder<MemberAbility>['rules'];
}

export interface SessionUser extends LightdashUserWithAbilityRules {
    ability: MemberAbility;





    requestContext?: {
        ip?: string;
        userAgent?: string;
        requestId?: string;
    };

    impersonation?: ImpersonationContext;







    serviceAccount?: {
        uuid: string;
        description?: string;
    };
}

export interface ImpersonationContext {
    adminId: string;
    adminEmail: string;
    adminFirstName?: string;
    adminLastName?: string;
    adminRole: string;
}

export interface UpdatedByUser {
    userUuid: string;
    firstName: string;
    lastName: string;
}

export interface OpenIdUser {
    openId: {
        subject: string;
        issuer: string;
        issuerType: OpenIdIdentityIssuerType;
        email: string;
        firstName: string | undefined;
        lastName: string | undefined;
        groups?: string[] | undefined;
        teamId?: string | undefined;
    };
}

export const isOpenIdUser = (user: AnyType): user is OpenIdUser =>
    typeof user === 'object' &&
    user !== null &&
    user.userUuid === undefined &&
    user.userId === undefined &&
    typeof user.openId === 'object' &&
    user.openId !== null &&
    typeof user.openId.subject === 'string' &&
    typeof user.openId.issuer === 'string' &&
    typeof user.openId.email === 'string' &&
    typeof user.openId.issuerType === 'string';

export type UserAllowedOrganization = {
    organizationUuid: string;
    name: string;
    membersCount: number;
};

export type ApiUserAllowedOrganizationsResponse = {
    status: 'ok';
    results: UserAllowedOrganization[];
};




export type ApiGetAuthenticatedUserResponse = {
    status: 'ok';
    results: LightdashUser & { impersonation: ImpersonationInfo | null };
};

export type ApiRegisterUserResponse = {
    status: 'ok';
    results: LightdashUser;
};

export type ApiLoginEmailOtpRequest = {
    email: string;
};

export type ApiLoginEmailOtpResponse = {
    status: 'ok';
};

export type ApiVerifyLoginEmailOtpRequest = {
    email: string;
    passcode: string;
};

export type ApiVerifyLoginEmailOtpResponse = {
    status: 'ok';
    results: LightdashUser;
};

export enum LocalIssuerTypes {
    EMAIL = 'email',
    EMAIL_OTP = 'emailOtp',
    API_TOKEN = 'apiToken',
}

export type LoginOptionTypes = OpenIdIdentityIssuerType | LocalIssuerTypes;

export type MobileLoginIntent = 'sso' | 'local';

export const isMobileLoginIntent = (
    value: unknown,
): value is MobileLoginIntent => value === 'sso' || value === 'local';

export type MobileLoginSsoProvider =
    | OpenIdIdentityIssuerType.GOOGLE
    | OpenIdIdentityIssuerType.OKTA
    | OpenIdIdentityIssuerType.ONELOGIN
    | OpenIdIdentityIssuerType.AZUREAD
    | OpenIdIdentityIssuerType.GENERIC_OIDC;

export const isMobileLoginSsoProvider = (
    value: unknown,
): value is MobileLoginSsoProvider =>
    value === OpenIdIdentityIssuerType.GOOGLE ||
    value === OpenIdIdentityIssuerType.OKTA ||
    value === OpenIdIdentityIssuerType.ONELOGIN ||
    value === OpenIdIdentityIssuerType.AZUREAD ||
    value === OpenIdIdentityIssuerType.GENERIC_OIDC;

export type MobileLoginSsoPresentation =
    | { kind: 'none' }
    | { kind: 'neutral' }
    | {
          kind: 'branded';
          provider: MobileLoginSsoProvider;
      };

export type LoginOptions = {
    showOptions: LoginOptionTypes[];
    forceRedirect?: boolean;
    redirectUri?: string;
    ssoPresentation?: MobileLoginSsoPresentation;
    localEmailAvailable?: boolean;
    managedSignIn?: ManagedSignIn;
};

export type UserLoginOptions = Pick<
    LoginOptions,
    'showOptions' | 'forceRedirect' | 'redirectUri'
>;

export type MobileLoginOptions = UserLoginOptions &
    Required<Pick<LoginOptions, 'ssoPresentation' | 'localEmailAvailable'>> &
    Pick<LoginOptions, 'managedSignIn'>;

export type ApiGetLoginOptionsResponse = {
    status: 'ok';
    results: LoginOptions;
};

export interface ImpersonationInfo {
    adminUserUuid: string;
    adminName: string;
    impersonatedUserUuid: string;
}

export type ApiStartImpersonationRequest = {
    targetUserUuid: string;
};

export type ApiStartImpersonationResponse = {
    status: 'ok';
    results: null;
};

export type ApiStopImpersonationResponse = {
    status: 'ok';
    results: null;
};

export type IntrinsicUserAttributes = {
    email?: string;
};

export const getIntrinsicUserAttributes = (
    user: Pick<LightdashUser, 'email'>,
): IntrinsicUserAttributes => ({
    email: user.email,
});
