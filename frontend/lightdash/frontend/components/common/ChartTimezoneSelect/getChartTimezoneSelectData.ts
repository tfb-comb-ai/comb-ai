// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
import {
    PROJECT_TIMEZONE_SETTING,
    TimeZone,
    USER_TIMEZONE_SETTING,
} from '@lightdash/common';

export type ChartTimezoneSelectGroup = {
    group: string;
    items: { value: string; label: string }[];
};




export const getChartTimezoneSelectData = (
    localTimezone: string | undefined,
): ChartTimezoneSelectGroup[] => {
    const specificZones = Object.keys(TimeZone)
        .filter((key) => isNaN(Number(key)))
        .map((key) => {
            const name = key.replaceAll('_', ' ');
            const label = key === localTimezone ? `${name} - Local` : name;
            return { value: key, label };
        });

    return [
        {
            group: 'Default',
            items: [
                { value: PROJECT_TIMEZONE_SETTING, get label() { return shuziBiTranslate("lightdash:ui_project_timezone_326a4e35"); } },
                { value: USER_TIMEZONE_SETTING, get label() { return shuziBiTranslate("lightdash:ui_user_timezone_4be81166"); } },
            ],
        },
        {
            group: 'Specific timezone',
            items: specificZones,
        },
    ];
};
