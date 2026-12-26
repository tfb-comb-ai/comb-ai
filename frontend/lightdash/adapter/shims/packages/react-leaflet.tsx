





import L from "leaflet";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const MapContext = createContext<L.Map | null>(null);

const ParentLayerContext = createContext<L.Layer | null>(null);

type EventHandlers = { eventHandlers?: L.LeafletEventHandlerFnMap };

export function useMap(): L.Map {
  const map = useContext(MapContext);
  if (!map) throw new Error("useMap() 只能在 <MapContainer> 里面用");
  return map;
}


export function useMapEvents(handlers: L.LeafletEventHandlerFnMap): L.Map {
  const map = useMap();
  const latest = useRef(handlers);
  latest.current = handlers;
  const names = Object.keys(handlers).sort().join(" ");
  useEffect(() => {
    if (!names) return;
    const forward: Record<string, L.LeafletEventHandlerFn> = {};
    for (const name of names.split(" ")) {
      forward[name] = (e) => {
        const handler = (latest.current as Record<string, L.LeafletEventHandlerFn | undefined>)[
          name
        ];
        handler?.(e);
      };
    }
    map.on(forward);
    return () => {
      map.off(forward);
    };
  }, [map, names]);
  return map;
}

function useEventHandlers(layer: L.Evented, eventHandlers: L.LeafletEventHandlerFnMap | undefined) {
  useEffect(() => {
    if (!eventHandlers) return;
    layer.on(eventHandlers);
    return () => {
      layer.off(eventHandlers);
    };
  }, [layer, eventHandlers]);
}


function useLayer<T extends L.Layer>(create: () => T): T {
  const map = useMap();
  const [layer] = useState(create);
  useEffect(() => {
    layer.addTo(map);
    return () => {
      layer.remove();
    };
  }, [layer, map]);
  return layer;
}

export type MapContainerProps = L.MapOptions & {
  children?: ReactNode;
  className?: string;
  id?: string;
  style?: CSSProperties;
};

export function MapContainer({ children, className, id, style, ...options }: MapContainerProps) {
  const node = useRef<HTMLDivElement>(null);
  const initial = useRef(options);
  const [map, setMap] = useState<L.Map | null>(null);
  useEffect(() => {
    if (!node.current) return;
    const el = node.current;

    const created = L.map(el, {
      trackResize: typeof ResizeObserver === "undefined",
      ...initial.current,
    });





    let lastFit: Parameters<L.Map["fitBounds"]> | null = null;
    let moved = false;
    let size = [el.clientWidth, el.clientHeight].join();
    let restore: [L.LatLng, number] | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fit = created.fitBounds.bind(created);
    const fitBounds = (bounds: L.LatLngBoundsExpression, options?: L.FitBoundsOptions) =>
      fit(bounds, { ...options, animate: false });
    created.fitBounds = (...args) => {
      lastFit = args;
      return fitBounds(...args);
    };
    const touched = () => {
      lastFit = null;
      moved = true;
    };
    for (const name of ["pointerdown", "wheel", "keydown"]) el.addEventListener(name, touched);
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (!el.clientWidth || !el.clientHeight) return;
            const now = [el.clientWidth, el.clientHeight].join();
            if (now === size) return;
            size = now;

            const loaded = (created as unknown as { _loaded?: boolean })._loaded;
            if (!restore && !moved && !lastFit && loaded)
              restore = [created.getCenter(), created.getZoom()];
            created.invalidateSize();
            if (lastFit) fitBounds(...lastFit);

            clearTimeout(timer);
            timer = setTimeout(() => {
              const view = restore;
              restore = null;

              if (view && !moved && !lastFit)
                created.setView(view[0], view[1], { reset: true } as L.ZoomPanOptions);
            }, 200);
          });
    resize?.observe(el);
    setMap(created);
    return () => {
      resize?.disconnect();
      clearTimeout(timer);
      for (const name of ["pointerdown", "wheel", "keydown"]) el.removeEventListener(name, touched);
      created.remove();
      setMap(null);
    };
  }, []);
  return (
    <div ref={node} className={className} id={id} style={style}>
      {map ? <MapContext.Provider value={map}>{children}</MapContext.Provider> : null}
    </div>
  );
}

export type TileLayerProps = L.TileLayerOptions & EventHandlers & { url: string };

export function TileLayer({ url, eventHandlers, ...options }: TileLayerProps) {
  const layer = useLayer(() => L.tileLayer(url, options));
  useEffect(() => {
    layer.setUrl(url);
  }, [layer, url]);
  useEventHandlers(layer, eventHandlers);
  return null;
}

type PathProps = EventHandlers & { pathOptions?: L.PathOptions; children?: ReactNode };

function usePath(layer: L.Path, { pathOptions, eventHandlers }: PathProps) {
  useEffect(() => {
    if (pathOptions) layer.setStyle(pathOptions);
  }, [layer, pathOptions]);
  useEventHandlers(layer, eventHandlers);
}

export type CircleMarkerProps = L.CircleMarkerOptions &
  PathProps & { center: L.LatLngExpression; radius?: number };

export function CircleMarker({
  center,
  radius,
  pathOptions,
  eventHandlers,
  children,
  ...options
}: CircleMarkerProps) {
  const layer = useLayer(() =>
    L.circleMarker(center, { ...options, ...pathOptions, ...(radius == null ? {} : { radius }) }),
  );
  useEffect(() => {
    layer.setLatLng(center);
  }, [layer, center]);
  useEffect(() => {
    if (radius != null) layer.setRadius(radius);
  }, [layer, radius]);
  usePath(layer, { pathOptions, eventHandlers });
  return <ParentLayerContext.Provider value={layer}>{children}</ParentLayerContext.Provider>;
}

export type PolygonProps = L.PolylineOptions &
  PathProps & {
    positions: L.LatLngExpression[] | L.LatLngExpression[][] | L.LatLngExpression[][][];
  };

export function Polygon({
  positions,
  pathOptions,
  eventHandlers,
  children,
  ...options
}: PolygonProps) {
  const layer = useLayer(() => L.polygon(positions, { ...options, ...pathOptions }));
  useEffect(() => {
    layer.setLatLngs(positions);
  }, [layer, positions]);
  usePath(layer, { pathOptions, eventHandlers });
  return <ParentLayerContext.Provider value={layer}>{children}</ParentLayerContext.Provider>;
}

export type GeoJSONProps = L.GeoJSONOptions &
  EventHandlers & {
    data: GeoJSON.GeoJsonObject | GeoJSON.GeoJsonObject[];
    children?: ReactNode;
  };


export function GeoJSON({ data, style, eventHandlers, children, ...options }: GeoJSONProps) {
  const layer = useLayer(() => L.geoJSON(data, { ...options, style }));
  useEffect(() => {
    if (style) layer.setStyle(style);
  }, [layer, style]);
  useEventHandlers(layer, eventHandlers);
  return <ParentLayerContext.Provider value={layer}>{children}</ParentLayerContext.Provider>;
}

export type TooltipProps = L.TooltipOptions & { children?: ReactNode };


export function Tooltip({ children, ...options }: TooltipProps) {
  const parent = useContext(ParentLayerContext);
  const initial = useRef(options);
  const [content] = useState(() => document.createElement("div"));
  useEffect(() => {
    if (!parent) return;
    parent.bindTooltip(L.tooltip(initial.current).setContent(content));
    return () => {
      parent.unbindTooltip();
    };
  }, [parent, content]);
  return createPortal(children, content);
}
