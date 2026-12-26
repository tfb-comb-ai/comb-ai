import { MapChartLocation } from "@lightdash/common";
import { describe, expect, it } from "vitest";

import { builtinGeoJsonUrl, retiredBasemap } from "./map-basemap";

describe("区域地图的内置底图", () => {
  it("只有美国有内置底图", () => {
    expect(builtinGeoJsonUrl(MapChartLocation.USA)).toBe("/geojson/us-states.geojson");
    expect(builtinGeoJsonUrl(MapChartLocation.WORLD)).toBeNull();
    expect(builtinGeoJsonUrl(MapChartLocation.EUROPE)).toBeNull();
    expect(builtinGeoJsonUrl(undefined)).toBeNull();
  });

  it("存成「世界」的老区域地图给提示，不去取已经没有的底图", () => {
    expect(retiredBasemap(false, MapChartLocation.WORLD)).toBe(true);
    expect(retiredBasemap(false, MapChartLocation.EUROPE)).toBe(true);
    expect(retiredBasemap(false, MapChartLocation.USA)).toBe(false);
    expect(retiredBasemap(false, MapChartLocation.CUSTOM)).toBe(false);

    expect(retiredBasemap(true, MapChartLocation.WORLD)).toBe(false);
  });
});
