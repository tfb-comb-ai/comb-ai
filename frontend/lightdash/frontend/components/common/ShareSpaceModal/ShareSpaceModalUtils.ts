// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
import { SpaceMemberRole } from '@lightdash/common';
import { UserAccessAction, type AccessOption } from './ShareSpaceSelect';

export const enum InheritanceType {
    INHERIT = 'inherit',
    OWN_ONLY = 'own_only',
}

export const RootInheritanceOptions: AccessOption[] = [
    {
        get title() { return shuziBiTranslate("lightdash:ui_inherited_access_3aa25d40"); },
        get description() { return shuziBiTranslate("lightdash:ui_all_members_of_this_project_can_access_this_space_65244241"); },
        selectDescription: 'All members of this project can access this space',
        value: InheritanceType.INHERIT,
    },
    {
        get title() { return shuziBiTranslate("lightdash:ui_restricted_access_93bad2a5"); },
        get description() { return shuziBiTranslate("lightdash:ui_only_invited_users_groups_can_access_this_space_0ed5f143"); },
        selectDescription: 'Only invited users & groups can access this space',
        value: InheritanceType.OWN_ONLY,
    },
];

export const NestedInheritanceOptions: AccessOption[] = [
    {
        get title() { return shuziBiTranslate("lightdash:ui_inherited_access_3aa25d40"); },
        get description() { return shuziBiTranslate("lightdash:ui_users_with_access_to_the_parent_space_also_have_access_here_884ce21e"); },
        selectDescription:
            "Access from parent spaces is added to this space's own access",
        value: InheritanceType.INHERIT,
    },
    {
        get title() { return shuziBiTranslate("lightdash:ui_restricted_access_93bad2a5"); },
        get description() { return shuziBiTranslate("lightdash:ui_only_invited_users_groups_as_well_as_admins_can_access_this_space_069cd58e"); },
        selectDescription:
            'This space ignores parent space permissions and uses only its own access list',
        value: InheritanceType.OWN_ONLY,
    },
];

export const getAccessColor = (
    role: SpaceMemberRole | UserAccessAction,
): [string, number] => {
    switch (role) {
        case SpaceMemberRole.ADMIN:
        case UserAccessAction.ADMIN:
            return ['blue', 6];
        case SpaceMemberRole.EDITOR:
        case UserAccessAction.EDITOR:
            return ['green', 6];
        case SpaceMemberRole.VIEWER:
        case UserAccessAction.VIEWER:
            return ['yellow', 8];
        case UserAccessAction.DELETE:
            return ['red', 6];
        default:
            return ['gray', 6];
    }
};
