// @ts-nocheck
import type { SpaceMemberRole } from '../space';

export type ContentAsCodeDirectAccessUser = {

    email: string;
    role: SpaceMemberRole;
};

export type ContentAsCodeDirectAccessGroup = {

    name: string;
    role: SpaceMemberRole;
};











export type ContentAsCodeDirectAccess = {
    users: ContentAsCodeDirectAccessUser[];
    groups: ContentAsCodeDirectAccessGroup[];
};
