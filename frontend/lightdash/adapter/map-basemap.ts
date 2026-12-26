/* SHUZI-PATCH



 */
import { MapChartLocation } from "@lightdash/common";

import { translate } from "@/i18n/runtime";


export function builtinGeoJsonUrl(mapType: MapChartLocation | undefined): string | null {
  return mapType === MapChartLocation.USA ? "/geojson/us-states.geojson" : null;
}


export function retiredBasemap(isLatLong: boolean, mapType: MapChartLocation | undefined): boolean {
  return !isLatLong && mapType !== MapChartLocation.CUSTOM && !builtinGeoJsonUrl(mapType);
}


export const DEFAULT_REGION = MapChartLocation.USA;

export const basemapText = {
  title: () => translate("host:m_059fb67310e9"),
  hint: () => translate("host:m_4584a60b4995"),
};
