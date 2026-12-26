// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
export interface AccessOption {
    title: string;
    description?: string;
    selectDescription: string;
    value: string;
}

export const enum UserAccessAction {
    DELETE = 'delete',
    VIEWER = 'viewer',
    EDITOR = 'editor',
    ADMIN = 'admin',
}

export const UserAccessOptions: AccessOption[] = [
    {
        get title() { return shuziBiTranslate("lightdash:ui_can_view_c377688a"); },
        selectDescription: `View space contents.`,
        value: UserAccessAction.VIEWER,
    },
    {
        get title() { return shuziBiTranslate("lightdash:ui_can_edit_bcbf1d1e"); },
        selectDescription: `Edit space contents.`,
        value: UserAccessAction.EDITOR,
    },
    {
        get title() { return shuziBiTranslate("lightdash:ui_full_access_001f58b3"); },
        selectDescription: `Manage space access and content.`,
        value: UserAccessAction.ADMIN,
    },
    {
        get title() { return shuziBiTranslate("lightdash:ui_no_access_8184cd47"); },
        selectDescription: `Remove user's access`,
        value: UserAccessAction.DELETE,
    },
];
