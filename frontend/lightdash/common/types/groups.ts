// @ts-nocheck
import type { KnexPaginatedData } from './knex-paginate';
import type { PromotionAction } from './promotion';

export type GroupAsCode = {
    version: 1;
    name: string;
    members: string[];
};

export type ApiGroupAsCodeListResponse = {
    status: 'ok';
    results: {
        groups: GroupAsCode[];
    };
};

export type ApiGroupAsCodeUpsertResponse = {
    status: 'ok';
    results: {
        action:
            | PromotionAction.CREATE
            | PromotionAction.UPDATE
            | PromotionAction.NO_CHANGES;
    };
};

export type Group = {



    uuid: string;



    name: string;



    createdAt: Date;



    createdByUserUuid: string | null;



    updatedAt: Date;



    updatedByUserUuid: string | null;



    organizationUuid: string;
};

export type CreateGroup = Pick<Group, 'name'> & {
    members?: Pick<GroupMember, 'userUuid'>[];
};

export type UpdateGroup = Pick<Group, 'name'>;




export type GroupMember = {




    userUuid: string;



    email: string;



    firstName: string;



    lastName: string;
};

export type GroupMembership = {
    groupUuid: string;
    userUuid: string;
};




export type GroupWithMembers = Group & {



    members: GroupMember[];
    memberUuids: string[];
};

export function isGroupWithMembers(
    g: Group | GroupWithMembers,
): g is GroupWithMembers {
    return Boolean(
        'members' in g && g.members && 'memberUuids' in g && g.memberUuids,
    );
}

export type UpdateGroupWithMembers = {
    name?: string;
    members?: Pick<GroupMember, 'userUuid'>[];
};

export type ApiGroupMembersResponse = {
    status: 'ok';
    results: GroupMember[];
};

export type ApiGroupResponse = {
    status: 'ok';
    results: Group | GroupWithMembers;
};

export type ApiCreateGroupResponse = {
    status: 'ok';
    results: GroupWithMembers;
};

export type ApiGroupListResponse = {
    status: 'ok';
    results: KnexPaginatedData<Group[] | GroupWithMembers[]>;
};
