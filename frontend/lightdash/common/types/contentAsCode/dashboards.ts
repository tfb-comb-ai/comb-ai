// @ts-nocheck
import type { PartialDeep } from 'type-fest';
import type { DashboardAsCodeLanguageMap } from '../../utils/i18n/dashboardAsCode';
import type { ContentVerificationInfo } from '../contentVerification';
import type {
    Dashboard,
    DashboardChartTileProperties,
    DashboardDataAppTileProperties,
    DashboardHeadingTileProperties,
    DashboardLoomTileProperties,
    DashboardMarkdownTileProperties,
    DashboardSqlChartTileProperties,
    DashboardTab,
    DashboardTile,
    DashboardTileTypes,
} from '../dashboard';
import type { DashboardFilterRule } from '../filter';
import type { PromotionChanges } from '../promotion';
import type { ContentAsCodeType } from './core';
import type { ContentAsCodeDirectAccess } from './directAccess';
import type { SpaceAsCode } from './spaces';

type DashboardTileAsCodeBase = {
    uuid: DashboardTile['uuid'] | undefined;
    tileSlug: string | undefined;
    type: DashboardTileTypes;




    x: DashboardTile['x'];



    y: DashboardTile['y'];



    h: DashboardTile['h'];




    w: DashboardTile['w'];

    tabSlug?: string | null;

    tabUuid?: DashboardTile['tabUuid'];
};

export type DashboardChartTileAsCode = DashboardTileAsCodeBase & {
    type: DashboardTileTypes.SAVED_CHART;
    properties: Pick<
        DashboardChartTileProperties['properties'],
        'title' | 'hideTitle' | 'chartName'
    > & { chartSlug: string | null };
};

export type DashboardSqlChartTileAsCode = DashboardTileAsCodeBase & {
    type: DashboardTileTypes.SQL_CHART;
    properties: Pick<
        DashboardSqlChartTileProperties['properties'],
        'title' | 'hideTitle' | 'chartName'
    > & { chartSlug: string | null };
};

export type DashboardMarkdownTileAsCode = DashboardTileAsCodeBase & {
    type: DashboardTileTypes.MARKDOWN;
    properties: DashboardMarkdownTileProperties['properties'];
};

export type DashboardLoomTileAsCode = DashboardTileAsCodeBase & {
    type: DashboardTileTypes.LOOM;
    properties: DashboardLoomTileProperties['properties'];
};

export type DashboardHeadingTileAsCode = DashboardTileAsCodeBase & {
    type: DashboardTileTypes.HEADING;
    properties: DashboardHeadingTileProperties['properties'];
};

export type DashboardDataAppTileAsCode = DashboardTileAsCodeBase & {
    type: DashboardTileTypes.DATA_APP;
    properties: Pick<
        DashboardDataAppTileProperties['properties'],
        'title' | 'hideTitle'
    > & {

        appSlug?: string | null;

        appUuid?: string;

        appDeletedAt?: string | null;
    };
};

export type DashboardTileAsCode =
    | DashboardChartTileAsCode
    | DashboardSqlChartTileAsCode
    | DashboardMarkdownTileAsCode
    | DashboardLoomTileAsCode
    | DashboardHeadingTileAsCode
    | DashboardDataAppTileAsCode;

export type DashboardTileWithSlug = DashboardTile & {
    tileSlug: string | undefined;
};

export type DashboardTabAsCode = {

    slug?: string;

    uuid?: DashboardTab['uuid'];



    name: string;



    order: number;
    hidden?: DashboardTab['hidden'];
};

export type DashboardAsCode = Omit<
    Pick<
        Dashboard,
        'name' | 'description' | 'tabs' | 'slug' | 'config' | 'parameters'
    >,
    'name' | 'slug' | 'tabs'
> & {



    name: string;



    slug: string;
    tabs: DashboardTabAsCode[];

    updatedAt?: Date;
    tiles: DashboardTileAsCode[];
    version: number;
    contentType?: ContentAsCodeType.DASHBOARD;
    spaceSlug: string;
    downloadedAt?: Date;
    filters?: {
        dimensions?: Omit<DashboardFilterRule, 'id'>[];
        metrics?: DashboardFilterRule[];
        tableCalculations?: DashboardFilterRule[];
    };






    ownerEmail?: string | null;





    verified?: boolean;

    verification?: ContentVerificationInfo | null;

    access?: ContentAsCodeDirectAccess;
};

export type ApiDashboardAsCodeListResponse = {
    status: 'ok';
    results: {
        dashboards: DashboardAsCode[];
        languageMap:
            | Array<
                  | PartialDeep<
                        DashboardAsCodeLanguageMap,
                        { recurseIntoArrays: true }
                    >
                  | undefined
              >
            | undefined;
        missingIds: string[];
        spaces: SpaceAsCode[];
        total: number;
        offset: number;
    };
};
export type DashboardAsCodeUpsertResult = PromotionChanges & {

    warnings?: string[];
};

export type ApiDashboardAsCodeUpsertResponse = {
    status: 'ok';
    results: DashboardAsCodeUpsertResult;
};
