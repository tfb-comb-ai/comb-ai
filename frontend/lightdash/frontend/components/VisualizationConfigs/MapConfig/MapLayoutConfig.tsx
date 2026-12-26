// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { DEFAULT_REGION, retiredBasemap } from "@/lightdash/adapter/map-basemap"; // SHUZI-PATCH
import {
    FeatureFlags,
    getItemId,
    getItemLabelWithoutTableName,
    isCustomDimension,
    isDimension,
    isMetric,
    isTableCalculation,
    MapChartLocation,
    MapChartType,
} from '@lightdash/common';
import {
    TextInput,
    Group,
    Loader,
    Stack,
    SegmentedControl,
    Select,
    Switch,
} from '@mantine/core';
import { memo, useEffect, useMemo, type FC } from 'react';
import {
    findMatchingProperty,
    useGeoJsonProperties,
} from '../../../hooks/useGeoJsonProperties';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import FieldSelect from '../../common/FieldSelect';
import { isMapVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { Config } from '../common/Config';
import MapFieldConfiguration from './MapFieldConfiguration';


const getRegionFieldConfig = (
    mapType: MapChartLocation | undefined,
): { label: string; description: string } => {
    switch (mapType) {
        case MapChartLocation.USA:
            return {
                get label() { return shuziBiTranslate("lightdash:ui_state_field_558ef197"); },
                get description() { return shuziBiTranslate("lightdash:ui_field_containing_state_codes_e_g_ca_ny_a305ea60"); },
            };
        case MapChartLocation.CUSTOM:
            return {
                get label() { return shuziBiTranslate("lightdash:ui_data_join_field_02e92b93"); },
                get description() { return shuziBiTranslate("lightdash:ui_field_containing_values_that_match_the_selected_map_join_field_036bc72f"); },
            };
        case MapChartLocation.WORLD:
        default:
            return {
                get label() { return shuziBiTranslate("lightdash:ui_country_code_field_iso3_38ace391"); },
                get description() { return shuziBiTranslate("lightdash:ui_field_containing_iso_3166_1_alpha_3_codes_e_g_usa_gbr_13a2d215"); },
            };
    }
};


const findLocationField = (
    itemsMap: Record<string, any> | undefined,
    mapType: MapChartLocation | undefined,
): string | undefined => {
    if (!itemsMap) return undefined;

    const items = Object.entries(itemsMap);


    const patterns =
        mapType === MapChartLocation.USA
            ? ['state_code', 'statecode', 'state']
            : ['iso3', 'country', 'country_code', 'countrycode'];

    for (const pattern of patterns) {
        const match = items.find(([_, item]) => {
            const name = (
                'label' in item
                    ? item.label
                    : 'displayName' in item
                      ? item.displayName
                      : 'name' in item
                        ? item.name
                        : ''
            ).toLowerCase();
            return name.includes(pattern);
        });
        if (match) return match[0];
    }
    return undefined;
};

export const Layout: FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, itemsMap } = useVisualizationContext();

    const isMapConfig = isMapVisualizationConfig(visualizationConfig);

    const hexbinFlag = useServerFeatureFlag(FeatureFlags.HexbinMap);
    const isHexbinEnabled = hexbinFlag.data?.enabled ?? false;


    const availableFields = useMemo(() => {
        if (!itemsMap) return [];

        return Object.values(itemsMap).filter(
            (item) =>
                isDimension(item) ||
                isCustomDimension(item) ||
                isMetric(item) ||
                isTableCalculation(item),
        );
    }, [itemsMap, shuziBiLocale]);


    const chartConfig = useMemo(
        () => (isMapConfig ? visualizationConfig.chartConfig : null),
        [isMapConfig, visualizationConfig.chartConfig, shuziBiLocale],
    );


    const proxiedGeoJsonUrl = useMemo(() => {
        if (!chartConfig) return null;
        const { mapType, customGeoJsonUrl } = chartConfig.validConfig;
        if (mapType !== MapChartLocation.CUSTOM || !customGeoJsonUrl) {
            return null;
        }

        const isExternalUrl =
            customGeoJsonUrl.startsWith('http://') ||
            customGeoJsonUrl.startsWith('https://');

        if (isExternalUrl) {
            return `/api/v1/geojson-proxy?url=${encodeURIComponent(
                customGeoJsonUrl,
            )}`;
        }
        return customGeoJsonUrl;
    }, [chartConfig, shuziBiLocale]);


    const {
        data: geoJsonPropertiesData,
        isLoading: isLoadingProperties,
        error: propertiesError,
    } = useGeoJsonProperties(proxiedGeoJsonUrl);


    const propertyOptions = useMemo(() => {
        if (!geoJsonPropertiesData?.properties) return [];
        return geoJsonPropertiesData.properties.map((prop) => ({
            value: prop,
            label: prop,
        }));
    }, [geoJsonPropertiesData, shuziBiLocale]);


    const validConfig = chartConfig?.validConfig;
    const setLocationFieldId = chartConfig?.setLocationFieldId;
    const setGeoJsonPropertyKey = chartConfig?.setGeoJsonPropertyKey;


    useEffect(() => {
        if (
            !validConfig ||
            !setLocationFieldId ||
            !setGeoJsonPropertyKey ||
            !itemsMap
        ) {
            return;
        }

        if (
            validConfig.locationType === MapChartType.AREA &&
            !validConfig.locationFieldId
        ) {
            const autoField = findLocationField(itemsMap, validConfig.mapType);
            if (autoField) {
                setLocationFieldId(autoField);

                if (validConfig.mapType === MapChartLocation.USA) {
                    setGeoJsonPropertyKey('code');
                } else {

                    setGeoJsonPropertyKey('ISO3166-1-Alpha-3');
                }
            }
        }
    }, [validConfig, itemsMap, setLocationFieldId, setGeoJsonPropertyKey]);


    const locationFieldLabel = useMemo(() => {
        if (!validConfig?.locationFieldId || !itemsMap) return undefined;
        const item = itemsMap[validConfig.locationFieldId];
        if (!item) return undefined;
        return 'label' in item
            ? item.label
            : 'displayName' in item
              ? item.displayName
              : 'name' in item
                ? (item as { name: string }).name
                : undefined;
    }, [validConfig?.locationFieldId, itemsMap, shuziBiLocale]);


    useEffect(() => {
        if (
            !validConfig ||
            !setGeoJsonPropertyKey ||
            !geoJsonPropertiesData ||
            validConfig.mapType !== MapChartLocation.CUSTOM ||
            validConfig.geoJsonPropertyKey
        ) {
            return;
        }

        const { properties, suggestedProperty } = geoJsonPropertiesData;


        const matchedProperty = findMatchingProperty(
            properties,
            locationFieldLabel,
        );

        if (matchedProperty) {
            setGeoJsonPropertyKey(matchedProperty);
        } else if (suggestedProperty) {
            setGeoJsonPropertyKey(suggestedProperty);
        }
    }, [
        validConfig,
        geoJsonPropertiesData,
        locationFieldLabel,
        setGeoJsonPropertyKey,
    ]);

    if (!isMapConfig || !chartConfig) {
        return null;
    }

    const { latitudeFieldId, longitudeFieldId } = chartConfig.validConfig;

    const {
        validConfig: config,
        setMapType,
        setCustomGeoJsonUrl,
        setLocationType,
        setLatitudeFieldId,
        setLongitudeFieldId,
        setLocationFieldId: setLocationField,
    } = chartConfig;

    const mapTypeOptions = [
        { value: MapChartLocation.USA, label: shuziBiTranslate("lightdash:ui_us_7477bba0") },
    ];


    const regionFieldConfig = getRegionFieldConfig(config.mapType);

    const locationType = config.locationType || MapChartType.SCATTER;







    const showHexbinOption =
        isHexbinEnabled ||
        hexbinFlag.isLoading ||
        locationType === MapChartType.HEXBIN;

    const locationTypeOptions = [
        { value: MapChartType.SCATTER, label: shuziBiTranslate("lightdash:ui_scatter_b44777e8") },
        { value: MapChartType.AREA, label: shuziBiTranslate("lightdash:ui_area_77a69256") },
        { value: MapChartType.HEATMAP, label: shuziBiTranslate("lightdash:ui_heatmap_9e526016") },
        ...(showHexbinOption
            ? [{ value: MapChartType.HEXBIN, label: shuziBiTranslate("lightdash:ui_hexbin_f8f6da13") }]
            : []),
    ];
    const isCustomMap = config.mapType === MapChartLocation.CUSTOM;


    const latitudeField = itemsMap
        ? config.latitudeFieldId
            ? itemsMap[config.latitudeFieldId]
            : undefined
        : undefined;
    const longitudeField = itemsMap
        ? config.longitudeFieldId
            ? itemsMap[config.longitudeFieldId]
            : undefined
        : undefined;
    const locationField = itemsMap
        ? config.locationFieldId
            ? itemsMap[config.locationFieldId]
            : undefined
        : undefined;


    const showValuesSection =
        locationType === MapChartType.SCATTER ||
        locationType === MapChartType.AREA ||
        locationType === MapChartType.HEXBIN;


    const isLatLonField = (fieldId: string): boolean => {

        if (fieldId === latitudeFieldId || fieldId === longitudeFieldId) {
            return true;
        }

        const item = itemsMap?.[fieldId];
        if (!item) return false;
        const label = getItemLabelWithoutTableName(item).toLowerCase();
        return (
            label === 'lat' ||
            label === 'latitude' ||
            label === 'lon' ||
            label === 'long' ||
            label === 'longitude'
        );
    };


    const valueFieldIds = itemsMap
        ? Object.keys(itemsMap).filter((fieldId) => !isLatLonField(fieldId))
        : [];

    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_map_type_3d304aca" /></Config.Heading>
                    <SegmentedControl
                        size="xs"
                        data={locationTypeOptions}
                        value={locationType}
                        onChange={(value) => {
                            setLocationType(
                                (value as MapChartType) || undefined,
                            );
                            // SHUZI-PATCH
                            if (
                                value === MapChartType.AREA &&
                                retiredBasemap(false, config.mapType)
                            ) {
                                setMapType(DEFAULT_REGION);
                            }
                        }}
                        fullWidth
                    />
                </Config.Section>
            </Config>

            {(locationType === MapChartType.SCATTER ||
                locationType === MapChartType.HEATMAP ||
                locationType === MapChartType.HEXBIN) && (
                <Config>
                    <Config.Section>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_coordinates_1e8a59a1" /></Config.Heading>
                        <Group gap="md" grow>
                            <FieldSelect
                                label={shuziBiTranslate("lightdash:ui_latitude_b86eb375")}
                                placeholder={shuziBiTranslate("lightdash:ui_select_field_10a4b0ef")}
                                item={latitudeField}
                                items={availableFields}
                                onChange={(newField) =>
                                    setLatitudeFieldId(
                                        newField
                                            ? getItemId(newField)
                                            : undefined,
                                    )
                                }
                                hasGrouping
                                clearable
                            />
                            <FieldSelect
                                label={shuziBiTranslate("lightdash:ui_longitude_0710edc8")}
                                placeholder={shuziBiTranslate("lightdash:ui_select_field_10a4b0ef")}
                                item={longitudeField}
                                items={availableFields}
                                onChange={(newField) =>
                                    setLongitudeFieldId(
                                        newField
                                            ? getItemId(newField)
                                            : undefined,
                                    )
                                }
                                hasGrouping
                                clearable
                            />
                        </Group>
                    </Config.Section>
                </Config>
            )}

            {locationType === MapChartType.AREA && (
                <>
                    <Config>
                        <Config.Section>
                            <Config.Heading><ShuziBiText i18nKey="lightdash:ui_location_a7e8eb9d" /></Config.Heading>

                            <Switch
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_custom_region_9291ce45")}
                                checked={isCustomMap}
                                onChange={(e) => {
                                    if (e.currentTarget.checked) {
                                        setMapType(MapChartLocation.CUSTOM);
                                    } else {
                                        setMapType(DEFAULT_REGION); // SHUZI-PATCH
                                        setCustomGeoJsonUrl(undefined);
                                    }
                                }}
                            />

                            {isCustomMap ? (
                                <>
                                    <TextInput
                                        size="xs"
                                        label={shuziBiTranslate("lightdash:ui_custom_geojson_url_934b2d28")}
                                        placeholder={shuziBiTranslate("lightdash:ui_https_example_com_map_geojson_4ace8931")}
                                        value={config.customGeoJsonUrl || ''}
                                        onChange={(e) =>
                                            setCustomGeoJsonUrl(
                                                e.currentTarget.value ||
                                                    undefined,
                                            )
                                        }
                                    />
                                    <Select
                                        label={shuziBiTranslate("lightdash:ui_map_join_field_9d021202")}
                                        description={shuziBiTranslate("lightdash:ui_property_from_geojson_file_to_join_on_13789d07")}
                                        placeholder={
                                            !config.customGeoJsonUrl
                                                ? 'Enter URL first'
                                                : isLoadingProperties
                                                  ? shuziBiTranslate("lightdash:native_filters_autocomplete_loading")
                                                  : propertyOptions.length === 0
                                                    ? 'No properties found'
                                                    : 'Select property'
                                        }
                                        data={propertyOptions}
                                        value={
                                            config.geoJsonPropertyKey || null
                                        }
                                        onChange={(value) =>
                                            setGeoJsonPropertyKey?.(
                                                value || undefined,
                                            )
                                        }
                                        disabled={
                                            !config.customGeoJsonUrl ||
                                            isLoadingProperties ||
                                            propertyOptions.length === 0
                                        }
                                        error={
                                            propertiesError
                                                ? `Failed to load: ${propertiesError.message}`
                                                : undefined
                                        }
                                        rightSection={
                                            isLoadingProperties ? (
                                                <Loader size="xs" />
                                            ) : undefined
                                        }
                                        clearable
                                        searchable
                                    />
                                </>
                            ) : (
                                <Select
                                    allowDeselect={false}
                                    label={shuziBiTranslate("lightdash:ui_map_region_1e9b8958")}
                                    disabled={isCustomMap}
                                    data={mapTypeOptions}
                                    value={
                                        config.mapType || null // SHUZI-PATCH
                                    }
                                    onChange={(value) =>
                                        setMapType(
                                            (value as MapChartLocation) ||
                                                undefined,
                                        )
                                    }
                                />
                            )}
                        </Config.Section>
                    </Config>

                    <Config>
                        <Config.Section>
                            <FieldSelect
                                label={regionFieldConfig.label}
                                placeholder={shuziBiTranslate("lightdash:ui_select_field_10a4b0ef")}
                                item={locationField}
                                items={availableFields}
                                description={regionFieldConfig.description}
                                onChange={(newField) =>
                                    setLocationField(
                                        newField
                                            ? getItemId(newField)
                                            : undefined,
                                    )
                                }
                                hasGrouping
                                clearable
                            />
                        </Config.Section>
                    </Config>
                </>
            )}

            {showValuesSection && valueFieldIds.length > 0 && (
                <Config>
                    <Config.Section>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_values_3d0b49d0" /></Config.Heading>
                        {valueFieldIds.map((fieldId) => (
                            <MapFieldConfiguration
                                key={fieldId}
                                fieldId={fieldId}
                            />
                        ))}
                    </Config.Section>
                </Config>
            )}
        </Stack>
    );
});
