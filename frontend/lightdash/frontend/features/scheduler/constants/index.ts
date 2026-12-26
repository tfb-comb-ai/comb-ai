// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";
export const CUSTOM_WIDTH_OPTIONS = [
    {
        get label() { return shuziBiTranslate("lightdash:ui_tablet_1000px_5d91ac03"); },
        value: '1000',
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_laptop_screen_1400px_35b34965"); },
        value: '1400',
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_external_monitor_1500px_5efb1035"); },
        value: '1500',
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_tv_screen_1600px_3dd70eeb"); },
        value: '1600',
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_large_monitor_1920px_c448cd4a"); },
        value: '1920',
    },
    {
        get label() { return shuziBiTranslate("lightdash:ui_ultra_wide_monitor_2560px_d174caa0"); },
        value: '2560',
    },
];
