// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate } from "@/lightdash/adapter/i18n";





const ZOOM_TO_RES: readonly number[] = [
    1,
    1,
    1,
    1,
    2,
    3,
    4,
    4,
    5,
    5,
    6,
    7,
    8,
    9,
    10,
    11,
];

const MAX_H3_RESOLUTION = 11;

export const zoomToResolution = (zoom: number): number => {
    const z = Math.floor(zoom);
    if (z < 0) return ZOOM_TO_RES[0];
    if (z >= ZOOM_TO_RES.length) return MAX_H3_RESOLUTION;
    return ZOOM_TO_RES[z];
};


export type HexbinSizePreset = {
    label: string;
    resolution: number;
};



export const HEXBIN_SIZE_PRESETS: readonly HexbinSizePreset[] = [
    { get label() { return shuziBiTranslate("lightdash:ui_block_42dab826"); }, resolution: 9 },
    { get label() { return shuziBiTranslate("lightdash:ui_neighborhood_e6c03216"); }, resolution: 7 },
    { get label() { return shuziBiTranslate("lightdash:ui_district_c8b736d1"); }, resolution: 6 },
    { get label() { return shuziBiTranslate("lightdash:ui_city_8d69ad0a"); }, resolution: 5 },
    { get label() { return shuziBiTranslate("lightdash:ui_metro_f945cbe5"); }, resolution: 4 },
    { get label() { return shuziBiTranslate("lightdash:ui_region_08cef440"); }, resolution: 3 },
    { get label() { return shuziBiTranslate("lightdash:ui_country_9ccef0fa"); }, resolution: 2 },
    { get label() { return shuziBiTranslate("lightdash:ui_continent_ee368edf"); }, resolution: 1 },
];

export const DEFAULT_FIXED_RESOLUTION = 4;
