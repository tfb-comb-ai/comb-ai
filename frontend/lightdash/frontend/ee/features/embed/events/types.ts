// @ts-nocheck



export enum LightdashEventType {
    LocationChanged = 'locationChanged',
    FilterChanged = 'filterChanged',
    TabChanged = 'tabChanged',
    Error = 'error',
    AllTilesLoaded = 'allTilesLoaded',
    ChartSaved = 'chartSaved',
}





export type FilterChangedPayload = {

    hasFilters: boolean;

    filterCount: number;
};





export type TabChangedPayload = {

    tabIndex: number;
};





export type ErrorPayload = {

    errorType: string;
};





export type AllTilesLoadedPayload = {

    tilesCount: number;

    loadTimeMs: number;
};

export type LocationChangedPayload = {
    pathname: string;
    search: string;
    href: string;
};





export type ChartSavedAction = 'created' | 'updated';

export type ChartSavedPayload = {
    chartUuid: string;
    action: ChartSavedAction;
};

export type LightdashEventPayload =
    | FilterChangedPayload
    | TabChangedPayload
    | ErrorPayload
    | AllTilesLoadedPayload
    | LocationChangedPayload
    | ChartSavedPayload;




export type LightdashEmbedEvent<T extends LightdashEventPayload | undefined> = {

    type: string;

    payload?: T;

    timestamp: number;
};
