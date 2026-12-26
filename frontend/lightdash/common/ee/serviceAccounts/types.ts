// @ts-nocheck
import { type ProjectMemberRole } from '../../types/projectMemberRole';

export enum ServiceAccountScope {
    SCIM_MANAGE = 'scim:manage',




    ORG_ADMIN = 'org:admin',
    ORG_EDIT = 'org:edit',
    ORG_READ = 'org:read',



    SYSTEM_MEMBER = 'system:member',
    SYSTEM_ADMIN = 'system:admin',
    SYSTEM_DEVELOPER = 'system:developer',
    SYSTEM_EDITOR = 'system:editor',
    SYSTEM_INTERACTIVE_VIEWER = 'system:interactive_viewer',
    SYSTEM_VIEWER = 'system:viewer',
}

export type ServiceAccount = {
    uuid: string;
    createdByUserUuid: string | null;




    createdBy: {
        userUuid: string;
        firstName: string;
        lastName: string;
    } | null;
    organizationUuid: string;
    createdAt: Date;
    expiresAt: Date | null;
    description: string;
    lastUsedAt: Date | null;
    rotatedAt: Date | null;
    scopes: ServiceAccountScope[];




    userUuid: string;




    roleUuid: string | null;
};

export type ServiceAccountWithToken = ServiceAccount & {
    token: string;
};









export type ServiceAccountWithProjectAccessCount = ServiceAccount & {
    projectAccessCount: number;
};














export type ServiceAccountProjectGrant = {
    projectUuid: string;
    projectName: string;
    role?: ProjectMemberRole;
    roleUuid?: string;
    roleName?: string;
};

export type ApiServiceAccountProjectGrantsResponse = {
    status: 'ok';
    results: ServiceAccountProjectGrant[];
};













export type ServiceAccountProjectAccessInput = {
    projectUuid: string;
    role?: ProjectMemberRole;
    roleUuid?: string;
};

export type ApiCreateServiceAccountRequest = Pick<
    ServiceAccount,
    'expiresAt' | 'description'
> & {


    scopes?: ServiceAccountScope[];
    roleUuid?: string | null;



    projectAccess?: ServiceAccountProjectAccessInput[];
};

export type ApiCreateServiceAccountResponse = {
    token: string;
    expiresAt: Date;
};

export type CreateServiceAccount = Pick<
    ServiceAccount,
    'organizationUuid' | 'expiresAt' | 'description'
> & {
    scopes?: ServiceAccountScope[];
    roleUuid?: string | null;
    projectAccess?: ServiceAccountProjectAccessInput[];
};
















export type UpdateServiceAccount = Pick<ServiceAccount, 'description'> & {
    scopes?: ServiceAccountScope[];
    roleUuid?: string | null;
    projectAccess?: ServiceAccountProjectAccessInput[];
};

export type ApiUpdateServiceAccountRequest = UpdateServiceAccount;
