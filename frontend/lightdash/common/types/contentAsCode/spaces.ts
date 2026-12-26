// @ts-nocheck
import type { SpaceMemberRole } from '../space';
import type { ContentAsCodeType } from './core';

export type SpaceAsCodeUserAccess = {

    email: string;
    role: SpaceMemberRole;
};

export type SpaceAsCodeGroupAccess = {

    name: string;
    role: SpaceMemberRole;
};

export type SpaceAsCodeAccess = {
    inheritParentPermissions: boolean;
    projectMemberAccessRole: SpaceMemberRole | null;
    users: SpaceAsCodeUserAccess[];
    groups: SpaceAsCodeGroupAccess[];
};

export type SpaceAsCode = {
    contentType: ContentAsCodeType.SPACE;

    version?: 1;

    spaceName: string;

    slug: string;

    access?: SpaceAsCodeAccess;
};

export type SpaceAsCodeSkip = {
    slug: string;
    reason: string;
};

export enum SpaceAsCodeAction {
    CREATE = 'CREATE',
    UPDATE = 'UPDATE',
    NO_CHANGES = 'NO_CHANGES',
}

export type ApiSpaceAsCodeListResponse = {
    status: 'ok';
    results: {
        spaces: SpaceAsCode[];
        skipped: SpaceAsCodeSkip[];
    };
};

export type ApiSpaceAsCodeUpsertResponse = {
    status: 'ok';
    results: {
        action: SpaceAsCodeAction;

        warnings?: string[];
    };
};
