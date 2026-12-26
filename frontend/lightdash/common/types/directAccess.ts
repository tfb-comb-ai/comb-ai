// @ts-nocheck
import { type UUID } from './api/uuid';
import { type SpaceMemberRole } from './space';






export enum DirectAccessResourceType {
    DOCUMENT = 'document',
    DASHBOARD = 'dashboard',
    CHART = 'chart',
    SQL_CHART = 'sqlChart',
    APP = 'app',
}

export enum DirectAccessPrincipalType {
    USER = 'user',
    GROUP = 'group',
}

export type DirectAccessUserPrincipal = {
    type: DirectAccessPrincipalType.USER;
    userUuid: UUID;
    firstName: string;
    lastName: string;
    email: string | null;
};

export type DirectAccessGroupPrincipal = {
    type: DirectAccessPrincipalType.GROUP;
    groupUuid: UUID;
    name: string;
};

export type DirectAccessPrincipal =
    | DirectAccessUserPrincipal
    | DirectAccessGroupPrincipal;





export type DirectAccessAssignment = {
    principal: DirectAccessPrincipal;
    role: SpaceMemberRole;
    grantedByUserUuid: UUID | null;
    createdAt: Date;
    updatedAt: Date;
};


export type DirectAccessPrincipalRef = {
    type: DirectAccessPrincipalType;
    uuid: UUID;
};

export type UpsertDirectAccessAssignmentRequest = {
    role: SpaceMemberRole;
};

export type ApiDirectAccessAssignmentsResponse = {
    status: 'ok';
    results: DirectAccessAssignment[];
};

export type ApiDirectAccessGroupsResponse = {
    status: 'ok';
    results: DirectAccessGroupPrincipal[];
};
