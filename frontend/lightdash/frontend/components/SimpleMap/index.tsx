// @ts-nocheck
// SHUZI-I18N:
import { basemapText, retiredBasemap } from '@/lightdash/adapter/map-basemap'; // SHUZI-PATCH
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    MapChartLocation,
    MapChartType,
    MapTileBackground,
} from '@lightdash/common';
import { useDisclosure } from '@mantine/hooks';
import { captureException } from '@sentry/react';
import { IconMap } from '@tabler/icons-react';
import { scaleSqrt } from 'd3-scale';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
    lazy,
    memo,
    Suspense,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type FC,
    type RefObject,
} from 'react';
import {
    CircleMarker,
    GeoJSON,
    MapContainer,
    Tooltip,
    useMap,
} from 'react-leaflet';
import * as topojson from 'topojson-client';
import type { Topology } from 'topojson-specification';
import useEmbed from '../../ee/providers/Embed/useEmbed';
import {
    explorerActions,
    useExplorerDispatch,
} from '../../features/explorer/store';
import useLeafletMapConfig, {
    type ScatterPoint,
    type TooltipFieldInfo,
} from '../../hooks/leaflet/useLeafletMapConfig';
import { useMapTileTelemetry } from '../../hooks/leaflet/useMapTileTelemetry';
import { useTileFallback } from '../../hooks/leaflet/useTileFallback';
import { useContextMenuPermissions } from '../../hooks/useContextMenuPermissions';
import { useProjectUuid } from '../../hooks/useProjectUuid';
import { useAccount } from '../../hooks/user/useAccount';
import { type MapUsageContext } from '../../providers/Tracking/types';
import useTracking from '../../providers/Tracking/useTracking';
import { EventName } from '../../types/Events';
import { createMultiColorScale } from '../../utils/colorUtils';
import { resolveRequestUrl } from '../../utils/request';
import Callout from '../common/Callout';
import LoadingChart from '../common/LoadingChart';
import SuboptimalState from '../common/SuboptimalState/SuboptimalState';
import { isMapVisualizationConfig } from '../LightdashVisualization/types';
import { useVisualizationContext } from '../LightdashVisualization/useVisualizationContext';
import HeatmapLayer from './HeatmapLayer';
import { MAX_HEXBIN_POINTS } from './hexbin/hexbinUtils';
import MapContextMenu from './MapContextMenu';
import MapLegend from './MapLegend';
import MapTileLayer from './MapTileLayer';

const HexbinLayer = lazy(() => import('./hexbin/HexbinLayer'));


interface LeafletMapPrototype {
    initialize: (id: string | HTMLElement, options?: L.MapOptions) => L.Map;
}

interface LeafletAugmentedContainer extends HTMLElement {
    _leaflet_id?: number;
    _leaflet_map?: L.Map;
}






(() => {
    const MapPrototype = L.Map.prototype as unknown as LeafletMapPrototype & {
        _getMapPanePos: () => L.Point;
        _mapPane: HTMLElement | undefined;
    };


    const originalMapInitialize = MapPrototype.initialize;
    MapPrototype.initialize = function (
        this: L.Map,
        id: string | HTMLElement,
        options?: L.MapOptions,
    ) {
        const container: LeafletAugmentedContainer | null =
            typeof id === 'string' ? document.getElementById(id) : id;
        if (container && container._leaflet_id) {
            const existingMap = container._leaflet_map;
            if (existingMap) {
                existingMap.remove();
            } else {
                delete container._leaflet_id;
            }
        }
        const result = originalMapInitialize.call(this, id, options);
        if (container) {
            container._leaflet_map = this;
        }
        return result;
    };


    const originalGetMapPanePos = MapPrototype._getMapPanePos;
    MapPrototype._getMapPanePos = function (
        this: typeof MapPrototype,
    ): L.Point {
        if (!this._mapPane) {
            return new L.Point(0, 0);
        }
        return originalGetMapPanePos.call(this);
    };
})();
import { MAP_FILL_NO_BASE_MAP_OPACITY } from './constants';
// eslint-disable-next-line css-modules/no-unused-class
import classes from './SimpleMap.module.css';


const getFormattedValue = (
    rowData: Record<string, any>,
    fieldId: string,
): string => {
    const field = rowData[fieldId];
    if (!field) return '';
    return field.value?.formatted ?? field.value?.raw ?? '';
};


type MapContentBaseProps = {
    tooltipFields: TooltipFieldInfo[];
    rowData: Record<string, any>;
    lat?: number;
    lon?: number;

    noData?: {
        locationLabel: string;
        locationValue: string;
    };
};

type MapTooltipContentProps = MapContentBaseProps;


const MapTooltipContent: FC<MapTooltipContentProps> = ({
    tooltipFields,
    rowData,
    lat,
    lon,
    noData,
}) => {
    const visibleFields = tooltipFields.filter((f) => f.visible);

    if (noData) {
        return (
            <div style={{ padding: '4px 6px' }}>
                <div style={{ fontSize: 14 }}>
                    <strong>{noData.locationLabel}:</strong>{' '}
                    {noData.locationValue}
                </div>
                <div
                    style={{
                        fontSize: 14,
                        color: '#868e96',
                        fontStyle: 'italic',
                    }}
                > <ShuziBiText i18nKey="lightdash:ui_no_data_3d8c6fae" /> </div>
            </div>
        );
    }

    return (
        <div style={{ padding: '4px 6px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {visibleFields.map((field) => (
                    <div key={field.fieldId} style={{ fontSize: 14 }}>
                        <strong>{field.label}:</strong>{' '}
                        {getFormattedValue(rowData, field.fieldId)}
                    </div>
                ))}
            </div>
            {lat !== undefined && lon !== undefined && (
                <div
                    style={{
                        fontSize: 12,
                        color: '#868e96',
                        marginTop: 8,
                    }}
                > <ShuziBiText i18nKey="lightdash:ui_lat_34ccfcce" /> {lat.toFixed(4)}<ShuziBiText i18nKey="lightdash:ui_lon_af56bfe9" /> {lon.toFixed(4)}
                </div>
            )}
        </div>
    );
};

const escapeHtml = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');


const getMapTooltipHtml = ({
    tooltipFields,
    rowData,
    lat,
    lon,
    noData,
}: MapContentBaseProps): string => {
    if (noData) {
        return `<div style="padding:4px 6px"><div style="font-size:14px"><strong>${escapeHtml(
            noData.locationLabel,
        )}:</strong> ${escapeHtml(
            noData.locationValue,
        )}</div><div style="font-size:14px;color:#868e96;font-style:italic">No data</div></div>`;
    }

    const rows = tooltipFields
        .filter((f) => f.visible)
        .map(
            (field) =>
                `<div style="font-size:14px"><strong>${escapeHtml(
                    field.label,
                )}:</strong> ${escapeHtml(
                    getFormattedValue(rowData, field.fieldId),
                )}</div>`,
        )
        .join('');
    const coords =
        lat !== undefined && lon !== undefined
            ? `<div style="font-size:12px;color:#868e96;margin-top:8px">Lat: ${lat.toFixed(
                  4,
              )}, Lon: ${lon.toFixed(4)}</div>`
            : '';
    return `<div style="padding:4px 6px"><div style="display:flex;flex-direction:column;gap:2px">${rows}</div>${coords}</div>`;
};


type MapMarkerProps = {
    point: ScatterPoint;
    radius: number;
    color: string;
    fillOpacity: number;
    tooltipFields: TooltipFieldInfo[];
    hideTooltip?: boolean;
    onClick?: (
        e: L.LeafletMouseEvent,
        rowData: Record<string, any>,
        copyValue: string,
        lat: number,
        lon: number,
    ) => void;
};

const getCopyValue = (
    tooltipFields: TooltipFieldInfo[],
    rowData: Record<string, any>,
): string => {
    const visibleFields = tooltipFields.filter((f) => f.visible);
    if (visibleFields.length === 0) return '';
    if (visibleFields.length === 1)
        return getFormattedValue(rowData, visibleFields[0].fieldId);
    return visibleFields
        .map((field) => getFormattedValue(rowData, field.fieldId))
        .join(', ');
};

const MapMarker: FC<MapMarkerProps> = ({
    point,
    radius,
    color,
    fillOpacity,
    tooltipFields,
    hideTooltip,
    onClick,
}) => {
    const handleClick = useCallback(
        (e: L.LeafletMouseEvent) => {
            const copyValue = getCopyValue(tooltipFields, point.rowData);
            onClick?.(e, point.rowData, copyValue, point.lat, point.lon);
        },
        [onClick, point.rowData, point.lat, point.lon, tooltipFields],
    );

    return (
        <CircleMarker
            center={[point.lat, point.lon]}
            radius={radius}
            pathOptions={{
                fillColor: color,
                color: '#fff',
                fillOpacity,
                weight: 1,
            }}
            eventHandlers={{
                click: handleClick,
                contextmenu: handleClick,
            }}
        >
            {!hideTooltip && (
                <Tooltip>
                    <MapTooltipContent
                        tooltipFields={tooltipFields}
                        rowData={point.rowData}
                        lat={point.lat}
                        lon={point.lon}
                    />
                </Tooltip>
            )}
        </CircleMarker>
    );
};


const MapRefUpdater: FC<{ mapRef: RefObject<L.Map | null> }> = ({ mapRef }) => {
    const map = useMap();
    useEffect(() => {
        mapRef.current = map;
        return () => {
            mapRef.current = null;
        };
    }, [map, mapRef]);
    return null;
};



const MapInteractionTracker: FC<{
    onInteraction: (type: 'zoom' | 'pan', zoomLevel: number) => void;
}> = ({ onInteraction }) => {
    const map = useMap();

    useEffect(() => {
        const handleZoom = () => onInteraction('zoom', map.getZoom());
        const handlePan = () => onInteraction('pan', map.getZoom());
        map.on('zoomend', handleZoom);
        map.on('dragend', handlePan);
        return () => {
            map.off('zoomend', handleZoom);
            map.off('dragend', handlePan);
        };
    }, [map, onInteraction]);

    return null;
};

const MapExtentTracker: FC = () => {
    const map = useMap();
    const dispatch = useExplorerDispatch();

    useEffect(() => {
        const updateExtent = () => {
            try {
                const center = map.getCenter();
                const zoom = map.getZoom();
                dispatch(
                    explorerActions.setMapExtent({
                        zoom,
                        lat: center.lat,
                        lng: center.lng,
                    }),
                );
            } catch {

            }
        };


        updateExtent();


        map.on('moveend', updateExtent);
        map.on('zoomend', updateExtent);

        return () => {
            map.off('moveend', updateExtent);
            map.off('zoomend', updateExtent);
            dispatch(explorerActions.setMapExtent(null));
        };
    }, [map, dispatch]);

    return null;
};




const MapBoundsFitter: FC<{
    geoJsonData: GeoJSON.FeatureCollection | null;
    scatterData: ScatterPoint[] | null;
    mapType: MapChartLocation;
    geoJsonUrl: string | null;
    hasSavedExtent: boolean;
}> = ({ geoJsonData, scatterData, mapType, geoJsonUrl, hasSavedExtent }) => {
    const map = useMap();

    const lastFittedRef = useRef<{
        mapType: MapChartLocation;
        geoJsonUrl: string | null;
        hasFitted: boolean;
    } | null>(null);

    useEffect(() => {

        if (hasSavedExtent) {
            lastFittedRef.current = { mapType, geoJsonUrl, hasFitted: true };
            return;
        }


        const isSameConfig =
            lastFittedRef.current &&
            lastFittedRef.current.mapType === mapType &&
            lastFittedRef.current.geoJsonUrl === geoJsonUrl &&
            lastFittedRef.current.hasFitted;

        if (isSameConfig) {
            return;
        }


        if (scatterData && scatterData.length > 0) {
            try {
                const points = scatterData.map(
                    (p) => [p.lat, p.lon] as L.LatLngTuple,
                );
                const bounds = L.latLngBounds(points);
                if (bounds.isValid()) {
                    map.fitBounds(bounds, { padding: [20, 20] });
                    lastFittedRef.current = {
                        mapType,
                        geoJsonUrl,
                        hasFitted: true,
                    };
                    return;
                }
            } catch (error) {
                console.warn('Failed to fit map to scatter bounds:', error);
            }
        }




        if (
            mapType === MapChartLocation.USA ||
            mapType === MapChartLocation.EUROPE ||
            mapType === MapChartLocation.WORLD
        ) {
            lastFittedRef.current = { mapType, geoJsonUrl, hasFitted: true };
            return;
        }


        if (geoJsonData && geoJsonData.features.length > 0) {
            try {
                const geoJsonLayer = L.geoJSON(geoJsonData);
                const bounds = geoJsonLayer.getBounds();
                if (bounds.isValid()) {
                    map.fitBounds(bounds, { padding: [20, 20] });
                    lastFittedRef.current = {
                        mapType,
                        geoJsonUrl,
                        hasFitted: true,
                    };
                }
            } catch (error) {
                console.warn('Failed to fit map to GeoJSON bounds:', error);
            }
        }


    }, [map, mapType, geoJsonUrl, geoJsonData, scatterData, hasSavedExtent]);

    return null;
};

const EmptyChart: FC<{ locationType?: MapChartType }> = ({ locationType }) => {
const shuziBiLocale = shuziBiUseLocale();

    const description =
        locationType === MapChartType.AREA
            ? 'Query metrics and dimensions with region data.'
            : 'Query metrics and dimensions with latitude/longitude data.';

    return (
        <div style={{ height: '100%', width: '100%', padding: '50px 0' }}>
            <SuboptimalState
                title={shuziBiTranslate("lightdash:ui_no_data_available_163afb9d")}
                description={description}
                icon={IconMap}
            />
        </div>
    );
};

type SimpleMapProps = {
    isInDashboard: boolean;
    $shouldExpand?: boolean;
    className?: string;
    onScreenshotReady?: () => void;
    onScreenshotError?: () => void;
};

const SimpleMap: FC<SimpleMapProps> = memo(
    ({ onScreenshotReady, onScreenshotError, ...props }) => {
        const {
            isLoading,
            visualizationConfig,
            resultsData,
            leafletMapRef,
            minimal,
            colorPalette,
            savedChartUuid,
        } = useVisualizationContext();
        const mapConfig = useLeafletMapConfig({
            isInDashboard: props.isInDashboard,
        });
        const tracking = useTracking({ failSilently: true });
        const { data: account } = useAccount();
        const projectUuid = useProjectUuid();
        const { embedToken } = useEmbed();
        const usageContext: MapUsageContext = embedToken
            ? 'embed'
            : minimal
              ? 'minimal'
              : props.isInDashboard
                ? 'dashboard'
                : 'explore';
        const {
            activeTile,
            activeBackground,
            hasFallenBack,
            tileLayerEventHandlers,
        } = useTileFallback(
            mapConfig?.tile ?? { url: null, attribution: '' },
            mapConfig?.tileBackground ?? MapTileBackground.OPENSTREETMAP,
            useCallback(
                (event) => {
                    captureException(
                        new Error(
                            `Map tile provider fallback: ${event.from} → ${event.to}`,
                        ),
                        {
                            tags: {
                                component: 'SimpleMap',
                                tileProviderFrom: event.from,
                                tileProviderTo: event.to,
                            },
                            extra: {
                                errorCount: event.errorCount,
                                successCount: event.successCount,
                            },
                        },
                    );
                    tracking?.track({
                        name: EventName.MAP_TILE_FALLBACK,
                        properties: {
                            userId: account?.user?.id ?? null,
                            organizationId:
                                account?.organization?.organizationUuid ?? null,
                            projectId: projectUuid ?? null,
                            chartId: savedChartUuid ?? null,
                            context: usageContext,
                            fromTileBackground: event.from,
                            toTileBackground: event.to,
                            errorCount: event.errorCount,
                            successCount: event.successCount,
                        },
                    });
                },
                [tracking, account, projectUuid, savedChartUuid, usageContext],
            ),
        );
        const {
            tileLayerEventHandlers: telemetryTileEventHandlers,
            recordInteraction,
        } = useMapTileTelemetry({
            chartId: savedChartUuid ?? null,
            projectId: projectUuid ?? null,
            organizationId: account?.organization?.organizationUuid ?? null,
            userId: account?.user?.id ?? null,
            context: usageContext,
            tileBackground:
                mapConfig?.tileBackground ?? MapTileBackground.OPENSTREETMAP,
            activeTileBackground: activeBackground,
            didFallback: hasFallenBack,
        });
        const combinedTileLayerEventHandlers = useMemo(
            () => ({
                tileerror: () => {
                    tileLayerEventHandlers.tileerror();
                    telemetryTileEventHandlers.tileerror();
                },
                tileload: () => {
                    tileLayerEventHandlers.tileload();
                    telemetryTileEventHandlers.tileload();
                },
            }),
            [tileLayerEventHandlers, telemetryTileEventHandlers],
        );
        const { shouldShowMenu } = useContextMenuPermissions({ minimal });


        const [
            contextMenuOpened,
            { open: openContextMenu, close: closeContextMenu },
        ] = useDisclosure();
        const [contextMenuProps, setContextMenuProps] = useState<{
            position: { left: number; top: number };
            rowData: Record<string, any>;
            copyValue: string;
            lat?: number;
            lon?: number;
            noData?: { locationLabel: string; locationValue: string };
        }>();

        const handleMapContextMenu = useCallback(
            (
                e: L.LeafletMouseEvent,
                rowData: Record<string, any>,
                copyValue: string,
                lat?: number,
                lon?: number,
                noData?: { locationLabel: string; locationValue: string },
            ) => {
                e.originalEvent.preventDefault();
                setContextMenuProps({
                    position: {
                        left: e.originalEvent.pageX,
                        top: e.originalEvent.pageY,
                    },
                    rowData,
                    copyValue,
                    lat,
                    lon,
                    noData,
                });
                openContextMenu();
            },
            [openContextMenu],
        );

        const handleCloseContextMenu = useCallback(() => {
            setContextMenuProps(undefined);
            closeContextMenu();
        }, [closeContextMenu]);



        const effectiveExtent = mapConfig?.extent;

        const [geoJsonData, setGeoJsonData] =
            useState<GeoJSON.FeatureCollection | null>(null);
        const [geoJsonLayerKey, setGeoJsonLayerKey] = useState(0);

        const hasSignaledScreenshotReady = useRef(false);

        useEffect(() => {
            if (hasSignaledScreenshotReady.current) return;
            if (!onScreenshotReady && !onScreenshotError) return;
            if (!isLoading) {
                onScreenshotReady?.();
                hasSignaledScreenshotReady.current = true;
            }
        }, [isLoading, mapConfig, onScreenshotReady, onScreenshotError]);


        useEffect(() => {
            resultsData?.setFetchAll(true);
        }, [resultsData]);


        useEffect(() => {
            if (!mapConfig?.geoJsonUrl || mapConfig.isLatLong) {
                setGeoJsonData(null);
                return;
            }


            setGeoJsonData(null);

            const loadGeoJson = async () => {
                try {
                    const response = await fetch(
                        resolveRequestUrl(mapConfig.geoJsonUrl!),
                    );
                    const data = await response.json();


                    if (data.type === 'Topology' && data.objects) {
                        const topology = data as Topology;
                        const objectKey = Object.keys(topology.objects)[0];
                        const geoJson = topojson.feature(
                            topology,
                            topology.objects[objectKey],
                        ) as GeoJSON.FeatureCollection;


                        if (geoJson.features) {
                            geoJson.features.forEach((feature) => {
                                if (
                                    feature.properties &&
                                    !feature.properties.name
                                ) {
                                    const propKeys = Object.keys(
                                        feature.properties,
                                    );
                                    if (propKeys.length > 0) {
                                        feature.properties.name = String(
                                            feature.properties[propKeys[0]],
                                        );
                                    }
                                }
                            });
                        }
                        setGeoJsonData(geoJson);
                    } else if (data.type === 'FeatureCollection') {


                        const validFeatures = (data.features || [])
                            .filter((feature: any) => {

                                if (!feature || !feature.geometry) return false;
                                if (!feature.geometry.type) return false;
                                if (!feature.geometry.coordinates) return false;
                                return true;
                            })
                            .map((feature: any) => ({

                                type: 'Feature' as const,
                                geometry: feature.geometry,
                                properties: feature.properties || {},
                            }));

                        const geoJson: GeoJSON.FeatureCollection = {
                            type: 'FeatureCollection',
                            features: validFeatures,
                        };


                        geoJson.features.forEach((feature) => {
                            if (
                                feature.properties &&
                                !feature.properties.name
                            ) {
                                const propKeys = Object.keys(
                                    feature.properties,
                                );
                                if (propKeys.length > 0) {
                                    feature.properties.name = String(
                                        feature.properties[propKeys[0]],
                                    );
                                }
                            }
                        });

                        setGeoJsonData(geoJson);
                    } else {
                        console.error('Unknown data format:', data.type);
                    }
                } catch (error) {
                    console.error('Failed to load GeoJSON:', error);
                }
            };

            void loadGeoJson();
        }, [mapConfig?.geoJsonUrl, mapConfig?.isLatLong]);




        useEffect(() => {
            if (
                !geoJsonData ||
                mapConfig?.isLatLong ||
                !geoJsonData.features?.length
            ) {
                return;
            }
            setGeoJsonLayerKey((key) => key + 1);
        }, [
            geoJsonData,
            mapConfig?.geoJsonUrl,
            mapConfig?.geoJsonPropertyKey,
            mapConfig?.regionData,
            mapConfig?.tooltipFields,
            mapConfig?.isLatLong,
        ]);


        const locationType = useMemo(
            () =>
                isMapVisualizationConfig(visualizationConfig)
                    ? visualizationConfig.chartConfig.validConfig.locationType
                    : undefined,
            [visualizationConfig],
        );


        const scatterData = useMemo(
            () => mapConfig?.scatterData || [],
            [mapConfig?.scatterData],
        );

        const scatterValueRange = useMemo(() => {
            const values = scatterData
                .map((d) => d.value)
                .filter((v): v is number => v !== null);
            return {
                min: values.length > 0 ? Math.min(...values, 0) : 0,
                max: values.length > 0 ? Math.max(...values, 1) : 1,
            };
        }, [scatterData]);

        const sizeScale = useMemo(() => {
            if (!mapConfig) return null;
            const sizeMin = mapConfig.sizeRange?.min ?? scatterValueRange.min;
            const sizeMax = mapConfig.sizeRange?.max ?? scatterValueRange.max;
            return scaleSqrt()
                .domain([sizeMin, sizeMax])
                .range([mapConfig.minBubbleSize, mapConfig.maxBubbleSize]);
        }, [mapConfig, scatterValueRange.min, scatterValueRange.max]);


        const scatterColorScale = useMemo(() => {
            if (!mapConfig) return null;
            return createMultiColorScale(
                scatterValueRange.min,
                scatterValueRange.max,
                mapConfig.colors.scale,
            );
        }, [mapConfig, scatterValueRange.min, scatterValueRange.max]);


        const categoricalColorMap = useMemo(() => {
            if (!mapConfig?.isCategoricalColor || !mapConfig.uniqueStringValues)
                return null;
            const map = new Map<string, string>();
            mapConfig.uniqueStringValues.forEach((val, idx) => {
                map.set(
                    val,
                    mapConfig.colorOverrides[val] ??
                        colorPalette[idx % colorPalette.length],
                );
            });
            return map;
        }, [mapConfig, colorPalette]);

        const heatmapPoints = useMemo((): [number, number, number][] => {
            const { min, max } = scatterValueRange;
            return scatterData.map((point) => {

                const scale =
                    point.value === null
                        ? 0.5
                        : max === min
                          ? 0.5
                          : (point.value - min) / (max - min);
                return [point.lat, point.lon, scale];
            });
        }, [scatterData, scatterValueRange]);

        const heatmapGradient = useMemo((): Record<number, string> => {
            if (!mapConfig) return {};
            const gradient: Record<number, string> = {};
            mapConfig.colors.scale.forEach((color, index) => {
                const position = index / (mapConfig.colors.scale.length - 1);
                gradient[position] = color;
            });
            return gradient;
        }, [mapConfig]);

        const isHeatmap = mapConfig?.locationType === MapChartType.HEATMAP;
        const isHexbin = mapConfig?.locationType === MapChartType.HEXBIN;

        const [hexbinTruncated, setHexbinTruncated] = useState<{
            totalPoints: number;
        } | null>(null);


        useEffect(() => {
            if (!isHexbin) setHexbinTruncated(null);
        }, [isHexbin]);


        const regionData = useMemo(
            () => mapConfig?.regionData || [],
            [mapConfig?.regionData],
        );

        const regionDataMap = useMemo(() => {
            const dataMap = new Map<
                string,
                {
                    value: number;
                    stringValue: string | null;
                    rowData?: Record<string, any>;
                }
            >();
            regionData.forEach((d) => {
                dataMap.set(d.name.toLowerCase(), {
                    value: d.value,
                    stringValue: d.stringValue,
                    rowData: d.rowData,
                });
            });
            return dataMap;
        }, [regionData]);

        const regionValueRange = useMemo(() => {
            const values = regionData.map((d) => d.value);
            return {
                min: values.length > 0 ? Math.min(...values) : 0,
                max: values.length > 0 ? Math.max(...values) : 1,
            };
        }, [regionData]);


        const hasBaseMap = !!mapConfig?.tile.url;
        const configuredOpacity = mapConfig?.dataLayerOpacity ?? 0.7;
        const fillOpacityWithData = hasBaseMap
            ? configuredOpacity
            : MAP_FILL_NO_BASE_MAP_OPACITY;
        const fillOpacityNoData = hasBaseMap
            ? configuredOpacity * 0.7
            : MAP_FILL_NO_BASE_MAP_OPACITY;
        const noDataColor = mapConfig?.noDataColor ?? '#f3f3f3';


        const regionColorScale = useMemo(() => {
            if (!mapConfig) return null;
            return createMultiColorScale(
                regionValueRange.min,
                regionValueRange.max,
                mapConfig.colors.scale,
            );
        }, [mapConfig, regionValueRange.min, regionValueRange.max]);

        const choroplethStyle = useCallback(
            (feature: any): L.PathOptions => {
                if (!feature?.properties || !mapConfig) {
                    return {
                        fillColor: noDataColor,
                        weight: 0.5,
                        opacity: 1,
                        color: '#999',
                        fillOpacity: fillOpacityNoData,
                    };
                }


                const propertyKey = mapConfig.geoJsonPropertyKey;
                const propertyValue = (
                    feature.properties[propertyKey] ||
                    feature.properties.name ||
                    feature.properties.NAME ||
                    ''
                )
                    .toString()
                    .toLowerCase();
                const regionEntry = regionDataMap.get(propertyValue);

                if (regionEntry !== undefined) {
                    let fillColor: string;
                    if (categoricalColorMap && regionEntry.stringValue) {
                        fillColor =
                            categoricalColorMap.get(regionEntry.stringValue) ??
                            noDataColor;
                    } else if (regionColorScale) {
                        fillColor = regionColorScale(regionEntry.value);
                    } else {
                        fillColor = noDataColor;
                    }
                    return {
                        fillColor,
                        weight: 1,
                        opacity: 1,
                        color: '#666',
                        fillOpacity: fillOpacityWithData,
                    };
                }

                return {
                    fillColor: noDataColor,
                    weight: 0.5,
                    opacity: 1,
                    color: '#999',
                    fillOpacity: fillOpacityNoData,
                };
            },
            [
                mapConfig,
                regionDataMap,
                regionColorScale,
                categoricalColorMap,
                noDataColor,
                fillOpacityNoData,
                fillOpacityWithData,
            ],
        );

        const onEachFeature = useCallback(
            (feature: GeoJSON.Feature, layer: L.Layer) => {

                const propertyKey = mapConfig?.geoJsonPropertyKey || 'name';
                const rawPropertyValue =
                    feature.properties?.[propertyKey] ||
                    feature.properties?.name ||
                    feature.properties?.NAME ||
                    '';
                const propertyValue = rawPropertyValue.toString().toLowerCase();
                const regionEntry = regionDataMap.get(propertyValue);
                const rowData = regionEntry?.rowData || {};


                const locationFieldLabel =
                    mapConfig?.tooltipFields.find(
                        (f) => f.fieldId === mapConfig?.locationFieldId,
                    )?.label || 'Location';
                const noData = regionEntry
                    ? undefined
                    : {
                          locationLabel: locationFieldLabel,
                          locationValue: rawPropertyValue.toString(),
                      };

                const tooltipHtml = getMapTooltipHtml({
                    tooltipFields: mapConfig?.tooltipFields || [],
                    rowData,
                    noData,
                });

                if (layer instanceof L.Path) {
                    layer.bindTooltip(tooltipHtml, { sticky: true });


                    const baseOpacity = regionEntry
                        ? fillOpacityWithData
                        : fillOpacityNoData;
                    const hoverOpacity = hasBaseMap ? 0.9 : 1;

                    const handleRegionClick = (e: L.LeafletMouseEvent) => {
                        layer.closeTooltip();
                        const copyValue = regionEntry?.rowData
                            ? getCopyValue(
                                  mapConfig?.tooltipFields || [],
                                  regionEntry.rowData,
                              )
                            : '';
                        handleMapContextMenu(
                            e,
                            rowData,
                            copyValue,
                            undefined,
                            undefined,
                            noData,
                        );
                    };

                    layer.on({
                        click: handleRegionClick,
                        contextmenu: handleRegionClick,
                        mouseover: () => {
                            layer.setStyle({
                                weight: 2,
                                fillOpacity: hoverOpacity,
                            });
                        },
                        mouseout: () => {
                            layer.setStyle({
                                weight: 1,
                                fillOpacity: baseOpacity,
                            });
                        },
                    });
                }
            },
            [
                regionDataMap,
                mapConfig?.geoJsonPropertyKey,
                mapConfig?.tooltipFields,
                mapConfig?.locationFieldId,
                handleMapContextMenu,
                hasBaseMap,
                fillOpacityWithData,
                fillOpacityNoData,
            ],
        );

        if (isLoading) {
            return <LoadingChart />;
        }

        if (!mapConfig) {
            return <EmptyChart locationType={locationType} />;
        }

        // SHUZI-PATCH
        if (retiredBasemap(mapConfig.isLatLong, mapConfig.mapType)) {
            return (
                <div style={{ height: '100%', width: '100%', padding: '50px 0' }}>
                    <SuboptimalState
                        title={basemapText.title()}
                        description={basemapText.hint()}
                        icon={IconMap}
                    />
                </div>
            );
        }


        if (mapConfig.isLatLong) {
            return (
                <div
                    className={`${classes.container} ${props.className ?? ''}`}
                    data-should-expand={props.$shouldExpand}
                    style={
                        mapConfig.backgroundColor
                            ? ({
                                  '--map-background-color':
                                      mapConfig.backgroundColor,
                              } as React.CSSProperties)
                            : undefined
                    }
                >
                    <MapContainer
                        center={[
                            effectiveExtent?.lat ?? 20,
                            effectiveExtent?.lng ?? 0,
                        ]}
                        zoom={effectiveExtent?.zoom ?? 2}
                        style={{ height: '100%', width: '100%' }}
                        scrollWheelZoom
                        minZoom={1}
                        maxBounds={[
                            [-90, -180],
                            [90, 180],
                        ]}
                        maxBoundsViscosity={1.0}
                    >
                        <MapRefUpdater mapRef={leafletMapRef} />
                        <MapInteractionTracker
                            onInteraction={recordInteraction}
                        />

                        {!props.isInDashboard && <MapExtentTracker />}
                        <MapBoundsFitter
                            geoJsonData={null}
                            scatterData={scatterData}
                            mapType={mapConfig.mapType}
                            geoJsonUrl={null}
                            hasSavedExtent={mapConfig.hasSavedExtent}
                        />
                        {activeTile.url && (
                            <MapTileLayer
                                key={activeTile.url}
                                tile={activeTile}
                                eventHandlers={combinedTileLayerEventHandlers}
                            />
                        )}
                        {isHexbin ? (
                            <Suspense fallback={null}>
                                <HexbinLayer
                                    points={scatterData}
                                    colorScale={mapConfig.colors.scale}
                                    opacity={mapConfig.hexbinConfig.opacity}
                                    valueFieldLabel={mapConfig.valueFieldLabel}
                                    sizingMode={
                                        mapConfig.hexbinConfig.sizingMode
                                    }
                                    fixedResolution={
                                        mapConfig.hexbinConfig.fixedResolution
                                    }
                                    valueBasis={
                                        mapConfig.hexbinConfig.valueBasis
                                    }
                                    aggregation={
                                        mapConfig.hexbinConfig.aggregation
                                    }
                                    showEmptyBins={
                                        mapConfig.hexbinConfig.showEmptyBins
                                    }
                                    emptyBinColor={
                                        mapConfig.hexbinConfig.emptyBinColor
                                    }
                                    onTruncated={setHexbinTruncated}
                                />
                            </Suspense>
                        ) : isHeatmap ? (
                            <HeatmapLayer
                                points={heatmapPoints}
                                options={{
                                    gradient: heatmapGradient,
                                    radius: mapConfig.heatmapConfig.radius,
                                    blur: mapConfig.heatmapConfig.blur,
                                    minOpacity: mapConfig.heatmapConfig.opacity,
                                }}
                            />
                        ) : (
                            sizeScale &&
                            (categoricalColorMap || scatterColorScale) &&
                            scatterData.map((point, idx) => {
                                const radius = sizeScale(point.sizeValue);

                                const color =
                                    categoricalColorMap && point.stringValue
                                        ? (categoricalColorMap.get(
                                              point.stringValue,
                                          ) ?? mapConfig.noDataColor)
                                        : point.value !== null &&
                                            scatterColorScale
                                          ? scatterColorScale(point.value)
                                          : mapConfig.noDataColor;

                                return (
                                    <MapMarker
                                        key={idx}
                                        point={point}
                                        radius={radius}
                                        color={color}
                                        fillOpacity={fillOpacityWithData}
                                        tooltipFields={mapConfig.tooltipFields}
                                        hideTooltip={contextMenuOpened}
                                        onClick={handleMapContextMenu}
                                    />
                                );
                            })
                        )}
                    </MapContainer>
                    {isHexbin && hexbinTruncated && (
                        <Callout variant="warning" mt="xs"> <ShuziBiText i18nKey="lightdash:ui_showing_hex_bins_for_the_first_d7ab9804" />{' '}
                            {MAX_HEXBIN_POINTS.toLocaleString()} <ShuziBiText i18nKey="lightdash:ui_points_of_3890bee8" />{' '}
                            {hexbinTruncated.totalPoints.toLocaleString()}<ShuziBiText i18nKey="lightdash:ui_reduce_the_result_set_for_accurate_binning_a5f797c5" /> </Callout>
                    )}
                    {mapConfig.showLegend &&
                        (mapConfig.valueRange ||
                            mapConfig.sizeRange ||
                            (mapConfig.isCategoricalColor &&
                                categoricalColorMap)) && (
                            <MapLegend
                                color={
                                    !mapConfig.isCategoricalColor &&
                                    mapConfig.valueRange
                                        ? {
                                              colors: mapConfig.colors.scale,
                                              formattedMin:
                                                  mapConfig.valueRange
                                                      .formattedMin,
                                              formattedMax:
                                                  mapConfig.valueRange
                                                      .formattedMax,
                                              label:
                                                  mapConfig.valueFieldLabel ??
                                                  undefined,
                                              opacity: fillOpacityWithData,
                                          }
                                        : undefined
                                }
                                categoricalColor={
                                    mapConfig.isCategoricalColor &&
                                    categoricalColorMap
                                        ? {
                                              entries: Array.from(
                                                  categoricalColorMap.entries(),
                                              ).map(([value, cColor]) => ({
                                                  value,
                                                  color: cColor,
                                              })),
                                              label:
                                                  mapConfig.valueFieldLabel ??
                                                  undefined,
                                              opacity: fillOpacityWithData,
                                          }
                                        : undefined
                                }
                                bubbleSize={
                                    mapConfig.sizeRange
                                        ? {
                                              minSize: mapConfig.minBubbleSize,
                                              maxSize: mapConfig.maxBubbleSize,
                                              formattedMin:
                                                  mapConfig.sizeRange
                                                      .formattedMin,
                                              formattedMax:
                                                  mapConfig.sizeRange
                                                      .formattedMax,
                                              label:
                                                  mapConfig.sizeFieldLabel ??
                                                  undefined,
                                          }
                                        : undefined
                                }
                            />
                        )}
                    {shouldShowMenu && (
                        <MapContextMenu
                            menuPosition={contextMenuProps?.position}
                            rowData={contextMenuProps?.rowData}
                            copyValue={contextMenuProps?.copyValue}
                            tooltipFields={mapConfig.tooltipFields}
                            lat={contextMenuProps?.lat}
                            lon={contextMenuProps?.lon}
                            noData={contextMenuProps?.noData}
                            opened={contextMenuOpened}
                            onClose={handleCloseContextMenu}
                        />
                    )}
                </div>
            );
        }


        if (!mapConfig.isLatLong) {
            return (
                <div
                    className={`${classes.container} ${props.className ?? ''}`}
                    data-should-expand={props.$shouldExpand}
                    style={
                        mapConfig.backgroundColor
                            ? ({
                                  '--map-background-color':
                                      mapConfig.backgroundColor,
                              } as React.CSSProperties)
                            : undefined
                    }
                >
                    <MapContainer
                        center={[
                            effectiveExtent?.lat ?? 20,
                            effectiveExtent?.lng ?? 0,
                        ]}
                        zoom={effectiveExtent?.zoom ?? 2}
                        style={{ height: '100%', width: '100%' }}
                        scrollWheelZoom
                        minZoom={1}
                        maxBounds={[
                            [-90, -180],
                            [90, 180],
                        ]}
                        maxBoundsViscosity={1.0}
                    >
                        <MapRefUpdater mapRef={leafletMapRef} />
                        <MapInteractionTracker
                            onInteraction={recordInteraction}
                        />

                        {!props.isInDashboard && <MapExtentTracker />}
                        <MapBoundsFitter
                            geoJsonData={geoJsonData}
                            scatterData={null}
                            mapType={mapConfig.mapType}
                            geoJsonUrl={mapConfig.geoJsonUrl}
                            hasSavedExtent={mapConfig.hasSavedExtent}
                        />
                        {activeTile.url && (
                            <MapTileLayer
                                key={activeTile.url}
                                tile={activeTile}
                                eventHandlers={combinedTileLayerEventHandlers}
                            />
                        )}
                        {geoJsonData?.features &&
                            geoJsonData.features.length > 0 && (
                                <GeoJSON
                                    key={`geojson-${mapConfig.geoJsonUrl}-${geoJsonLayerKey}-${geoJsonData.features.length}`}
                                    data={geoJsonData}
                                    style={choroplethStyle}
                                    onEachFeature={onEachFeature}
                                />
                            )}
                    </MapContainer>
                    {mapConfig.showLegend &&
                        (mapConfig.valueRange ||
                            (mapConfig.isCategoricalColor &&
                                categoricalColorMap)) && (
                            <MapLegend
                                color={
                                    !mapConfig.isCategoricalColor &&
                                    mapConfig.valueRange
                                        ? {
                                              colors: mapConfig.colors.scale,
                                              formattedMin:
                                                  mapConfig.valueRange
                                                      .formattedMin,
                                              formattedMax:
                                                  mapConfig.valueRange
                                                      .formattedMax,
                                              label:
                                                  mapConfig.valueFieldLabel ??
                                                  undefined,
                                              opacity: fillOpacityWithData,
                                          }
                                        : undefined
                                }
                                categoricalColor={
                                    mapConfig.isCategoricalColor &&
                                    categoricalColorMap
                                        ? {
                                              entries: Array.from(
                                                  categoricalColorMap.entries(),
                                              ).map(([value, cColor]) => ({
                                                  value,
                                                  color: cColor,
                                              })),
                                              label:
                                                  mapConfig.valueFieldLabel ??
                                                  undefined,
                                              opacity: fillOpacityWithData,
                                          }
                                        : undefined
                                }
                            />
                        )}
                    {shouldShowMenu && (
                        <MapContextMenu
                            menuPosition={contextMenuProps?.position}
                            rowData={contextMenuProps?.rowData}
                            copyValue={contextMenuProps?.copyValue}
                            tooltipFields={mapConfig.tooltipFields}
                            lat={contextMenuProps?.lat}
                            lon={contextMenuProps?.lon}
                            noData={contextMenuProps?.noData}
                            opened={contextMenuOpened}
                            onClose={handleCloseContextMenu}
                        />
                    )}
                </div>
            );
        }

        return <EmptyChart locationType={locationType} />;
    },
);

export default SimpleMap;
