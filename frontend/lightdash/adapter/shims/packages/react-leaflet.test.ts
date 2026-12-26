// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement as h, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as shim from "./react-leaflet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const lightdashRoot = join(__dirname, "..", "..", "..");

function vendoredFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return vendoredFiles(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("react-leaflet 替身：守护", () => {
  it("上游从 react-leaflet 取的每个名字替身都有（升级后上游多用了一个就在这里失败）", () => {
    const missing: string[] = [];
    let importers = 0;
    for (const file of vendoredFiles(join(lightdashRoot, "frontend"))) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(
        /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]react-leaflet['"]/g,
      )) {
        importers += 1;
        for (const raw of m[1].split(",")) {
          const name = raw
            .replace(/^\s*type\s+/, "")
            .split(/\s+as\s+/)[0]
            .trim();
          if (!name || /Props$/.test(name)) continue;
          if (!(name in shim)) missing.push(`${file.slice(lightdashRoot.length)}: ${name}`);
        }
      }
      expect(src).not.toMatch(/from\s+['"]react-leaflet\/|from\s+['"]@react-leaflet\//);
    }
    expect(importers).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});

describe("react-leaflet 替身：行为", () => {
  let container: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    container = null;
    root = null;
  });

  function render(node: ReactNode) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(node));
  }

  it("建出地图，子组件拿得到 map，图层挂上去；卸载后地图销毁", () => {
    let seen: L.Map | null = null;
    const Probe = () => {
      seen = shim.useMap();
      return null;
    };
    render(
      h(
        shim.MapContainer,
        { center: [31.2, 121.5], zoom: 4, style: { height: 200 } },
        h(Probe),
        h(shim.CircleMarker, {
          center: [31.2, 121.5],
          radius: 7,
          pathOptions: { color: "#123456" },
        }),
      ),
    );
    expect(seen).toBeInstanceOf(L.Map);
    const markers: L.CircleMarker[] = [];
    seen!.eachLayer((l) => {
      if (l instanceof L.CircleMarker) markers.push(l);
    });
    expect(markers).toHaveLength(1);
    expect(markers[0].getRadius()).toBe(7);
    expect(markers[0].options.color).toBe("#123456");
    const map = seen!;
    act(() => root!.unmount());
    root = null;
    expect(() => map.getCenter()).toThrow();
  });

  it("容器尺寸变了：重量尺寸，并按上一次 fitBounds 重算视野；用户动过地图就不再重算（#465）", () => {
    const observers: Array<() => void> = [];
    const RO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: () => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      let map: L.Map | null = null;
      const Probe = () => {
        map = shim.useMap();
        return null;
      };
      render(h(shim.MapContainer, { center: [0, 0], zoom: 2 }, h(Probe)));
      const el = map!.getContainer();
      let height = 800;
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 1106 });
      Object.defineProperty(el, "clientHeight", { configurable: true, get: () => height });
      map!.invalidateSize();

      const points: L.LatLngTuple[] = [
        [23.02, 113.75],
        [23.02, 113.12],
        [24.48, 118.09],
        [22.54, 114.06],
        [23.13, 113.26],
      ];
      const bounds = L.latLngBounds(points);
      map!.fitBounds(bounds, { padding: [20, 20] });
      const tallZoom = map!.getZoom();
      height = 292;
      observers.forEach((cb) => cb());
      expect(map!.getSize().y).toBe(292);
      expect(map!.getZoom()).toBeLessThan(tallZoom);
      expect(map!.getBounds().contains(bounds)).toBe(true);

      el.dispatchEvent(new Event("pointerdown"));
      map!.setZoom(10);
      height = 600;
      observers.forEach((cb) => cb());
      expect(map!.getZoom()).toBe(10);
    } finally {
      globalThis.ResizeObserver = RO;
    }
  });

  it("容器尺寸变了、没有 fitBounds、用户没动过：停下后中心和缩放原样不变；连续变尺寸时只在停下后还原一次", () => {
    const observers: Array<() => void> = [];
    const RO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: () => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    vi.useFakeTimers();
    try {
      let map: L.Map | null = null;
      const Probe = () => {
        map = shim.useMap();
        return null;
      };
      const center: L.LatLngTuple = [33.123457, 108.654321];
      render(h(shim.MapContainer, { center, zoom: 4 }, h(Probe)));
      const el = map!.getContainer();
      let height = 456;
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 1106 });
      Object.defineProperty(el, "clientHeight", { configurable: true, get: () => height });
      observers.forEach((cb) => cb());
      vi.advanceTimersByTime(300);
      height = 292;
      observers.forEach((cb) => cb());
      vi.advanceTimersByTime(300);
      expect(map!.getSize().y).toBe(292);
      expect([map!.getCenter().lat, map!.getCenter().lng]).toEqual(center);
      expect(map!.getZoom()).toBe(4);


      let resets = 0;
      map!.on("viewprereset", () => resets++);
      for (let i = 1; i <= 10; i++) {
        height = 292 + i * 20;
        observers.forEach((cb) => cb());
        vi.advanceTimersByTime(40);
      }
      expect(resets).toBe(0);
      expect(map!.getSize().y).toBe(492);
      vi.advanceTimersByTime(300);
      expect(resets).toBe(1);
      expect([map!.getCenter().lat, map!.getCenter().lng]).toEqual(center);
    } finally {
      vi.useRealTimers();
      globalThis.ResizeObserver = RO;
    }
  });

  describe("一串尺寸变化之后还原精确中心：中途有变故就不还原", () => {
    const observers: Array<() => void> = [];
    const RO = globalThis.ResizeObserver;
    let map: L.Map;
    let height = 456;
    const resize = (h: number) => {
      height = h;
      observers.forEach((cb) => cb());
    };

    const restored = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.some((c) => (c[2] as { reset?: boolean } | undefined)?.reset);

    afterEach(() => {
      vi.useRealTimers();
      globalThis.ResizeObserver = RO;
      observers.length = 0;
    });

    function setup() {
      globalThis.ResizeObserver = class {
        constructor(cb: () => void) {
          observers.push(cb);
        }
        observe() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
      vi.useFakeTimers();
      const Probe = () => {
        map = shim.useMap();
        return null;
      };
      render(h(shim.MapContainer, { center: [33.123457, 108.654321], zoom: 4 }, h(Probe)));
      const el = map.getContainer();
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 1106 });
      Object.defineProperty(el, "clientHeight", { configurable: true, get: () => height });
      resize(456);
      vi.advanceTimersByTime(300);
      return { el, setView: vi.spyOn(map, "setView") };
    }

    it("中途用户动了地图：停下后不还原", () => {
      const { el, setView } = setup();
      resize(400);
      el.dispatchEvent(new Event("pointerdown"));
      resize(350);
      vi.advanceTimersByTime(300);
      expect(restored(setView)).toBe(false);
    });

    it("中途出现 fitBounds：停下后不还原，视野按 fitBounds", () => {
      const { setView } = setup();
      const bounds = L.latLngBounds([
        [22.54, 114.06],
        [24.48, 118.09],
      ]);
      resize(400);
      map.fitBounds(bounds);
      resize(350);
      vi.advanceTimersByTime(300);
      expect(restored(setView)).toBe(false);
      expect(map.getBounds().contains(bounds)).toBe(true);
    });

    it("卸载后定时器不再触发", () => {
      const { setView } = setup();
      resize(400);
      act(() => root?.unmount());
      root = null;
      vi.advanceTimersByTime(300);
      expect(setView).not.toHaveBeenCalled();
    });
  });

  it("属性变化更新图层，而不是重建", () => {
    let map: L.Map | null = null;
    const Probe = () => {
      map = shim.useMap();
      return null;
    };
    const tree = (radius: number, color: string) =>
      h(
        shim.MapContainer,
        { center: [0, 0], zoom: 2 },
        h(Probe),
        h(shim.CircleMarker, { center: [0, 0], radius, pathOptions: { color } }),
      );
    render(tree(3, "red"));
    const first: L.Layer[] = [];
    map!.eachLayer((l) => void first.push(l));
    act(() => root!.render(tree(9, "blue")));
    const second: L.CircleMarker[] = [];
    map!.eachLayer((l) => {
      if (l instanceof L.CircleMarker) second.push(l);
    });
    expect(second).toHaveLength(1);
    expect(first).toContain(second[0]);
    expect(second[0].getRadius()).toBe(9);
    expect(second[0].options.color).toBe("blue");
  });

  it("Tooltip 把 React 内容放进挂在父图层上的提示框", () => {
    let layer: L.Polygon | null = null;
    let map: L.Map | null = null;
    const Probe = () => {
      map = shim.useMap();
      return null;
    };
    render(
      h(
        shim.MapContainer,
        { center: [0, 0], zoom: 2 },
        h(Probe),
        h(
          shim.Polygon,
          {
            positions: [
              [0, 0],
              [0, 1],
              [1, 1],
            ],
            pathOptions: { interactive: false },
          },
          h(shim.Tooltip, { sticky: true }, h("b", null, "上海 42")),
        ),
      ),
    );
    map!.eachLayer((l) => {
      if (l instanceof L.Polygon) layer = l;
    });
    const tip = layer!.getTooltip();
    expect(tip?.options.sticky).toBe(true);
    expect((tip?.getContent() as HTMLElement).innerHTML).toBe("<b>上海 42</b>");
  });

  it("GeoJSON 按数据建图层，style 函数用于每个要素", () => {
    let map: L.Map | null = null;
    const Probe = () => {
      map = shim.useMap();
      return null;
    };
    const data = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { v: 1 },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [0, 1],
                [1, 1],
                [0, 0],
              ],
            ],
          },
        },
      ],
    } as GeoJSON.FeatureCollection;
    const seen: unknown[] = [];
    render(
      h(
        shim.MapContainer,
        { center: [0, 0], zoom: 2 },
        h(Probe),
        h(shim.GeoJSON, {
          data,
          style: (f) => {
            seen.push(f?.properties?.v);
            return { color: "green" };
          },
          onEachFeature: (_f: unknown, l: L.Layer) => l.bindTooltip("x"),
        }),
      ),
    );
    const polys: L.Polygon[] = [];
    map!.eachLayer((l) => {
      if (l instanceof L.Polygon) polys.push(l);
    });
    expect(polys).toHaveLength(1);
    expect(polys[0].options.color).toBe("green");
    expect(polys[0].getTooltip()).toBeDefined();
    expect(seen).toContain(1);
  });

  it("useMapEvents 收到地图事件", () => {
    const got: string[] = [];
    let map: L.Map | null = null;
    const Listener = () => {
      map = shim.useMapEvents({ moveend: () => got.push("moveend") });
      return null;
    };
    render(h(shim.MapContainer, { center: [0, 0], zoom: 2 }, h(Listener)));
    act(() => void map!.fire("moveend"));
    expect(got).toEqual(["moveend"]);
  });

  it("TileLayer 用给的地址，eventHandlers 挂在图层上", () => {
    let map: L.Map | null = null;
    const Probe = () => {
      map = shim.useMap();
      return null;
    };
    const loads: string[] = [];
    render(
      h(
        shim.MapContainer,
        { center: [0, 0], zoom: 2 },
        h(Probe),
        h(shim.TileLayer, {
          url: "/api/tiles/{z}/{x}/{y}.png",
          attribution: "x",
          eventHandlers: { tileerror: () => loads.push("err") },
        }),
      ),
    );
    const tiles: L.TileLayer[] = [];
    map!.eachLayer((l) => {
      if (l instanceof L.TileLayer) tiles.push(l);
    });
    expect(tiles).toHaveLength(1);
    expect((tiles[0] as unknown as { _url: string })._url).toBe("/api/tiles/{z}/{x}/{y}.png");
    act(() => void tiles[0].fire("tileerror"));
    expect(loads).toEqual(["err"]);
  });

  it("在 MapContainer 外面用 useMap 明确报错", () => {
    const Bad = () => {
      shim.useMap();
      return null;
    };
    const err = console.error;
    console.error = () => {};
    try {
      expect(() => render(h(Bad))).toThrow(/MapContainer/);
    } finally {
      console.error = err;
    }
  });
});
