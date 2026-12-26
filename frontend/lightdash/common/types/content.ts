// @ts-nocheck
import { type AppVersionStatus, type DataAppTemplate } from '../ee/apps/types';
import { type ContentVerificationInfo } from './contentVerification';
import { type DashboardOwner } from './dashboard';
import type { KnexPaginatedData } from './knex-paginate';
import { type ChartKind } from './savedCharts';
import { type SpaceMemberRole } from './space';
import { type SessionUser } from './user';

export enum ContentType {
    CHART = 'chart',
    DASHBOARD = 'dashboard',
    SPACE = 'space',
    DATA_APP = 'data_app',
    DOCUMENT = 'document',
}

export interface Content {
    contentType: ContentType;
    uuid: string;
    slug: string;
    name: string;
    description: string | null;
    createdAt: Date;
    createdBy: {
        uuid: string;
        firstName: string;
        lastName: string;
    } | null;
    lastUpdatedAt: Date | null;
    lastUpdatedBy: {
        uuid: string;
        firstName: string;
        lastName: string;
    } | null;
    project: {
        uuid: string;
        name: string;
    };
    organization: {
        uuid: string;
        name: string;
    };
    space: {
        uuid: string;
        name: string;
    };
    pinnedList: {
        uuid: string;
    } | null;
    views: number;
    firstViewedAt: Date | null;
    lastViewedAt?: Date | null;
    verification: ContentVerificationInfo | null;
}

export enum ContentSortByColumns {
    NAME = 'name',
    SPACE_NAME = 'space_name',
    LAST_UPDATED_AT = 'last_updated_at',
    VIEWS = 'views',
}



export enum ChartSourceType {
    DBT_EXPLORE = 'dbt_explore',
    SQL = 'sql',
}

export interface ChartContent extends Content {
    contentType: ContentType.CHART;


    directAccessRoles: SpaceMemberRole[];
    source: ChartSourceType;
    chartKind: ChartKind;
    dashboard: {
        uuid: string;
        name: string;
    } | null;
}



export interface DashboardContent extends Content {
    contentType: ContentType.DASHBOARD;
    directAccessRoles: SpaceMemberRole[];
    owner: DashboardOwner | null;
}

export interface DocumentContentItem extends Content {
    contentType: ContentType.DOCUMENT;
    directAccessRoles: SpaceMemberRole[];
}



export interface DataAppContent extends Omit<Content, 'space' | 'pinnedList'> {
    contentType: ContentType.DATA_APP;
    directAccessRoles: SpaceMemberRole[];

    space: {
        uuid: string;
        name: string;
    } | null;
    latestVersionNumber: number | null;
    latestVersionStatus: AppVersionStatus | null;
    latestReadyVersionNumber: number | null;
    pinnedList: {
        uuid: string;
        order: number;
    } | null;

    template: DataAppTemplate | null;
}

export interface SpaceContentBase extends Content {
    contentType: ContentType.SPACE;
    inheritParentPermissions: boolean;
    dashboardCount: number;
    chartCount: number;
    childSpaceCount: number;
    appCount: number;
    documentCount: number;
    pinnedList: {
        uuid: string;
        order: number;
    } | null;
    parentSpaceUuid: string | null;
    path: string;
}

export interface SpaceContent extends SpaceContentBase {
    access: string[];
}




export type SummaryContentBase =
    | ChartContent
    | DashboardContent
    | SpaceContentBase
    | DocumentContentItem
    | DataAppContent;


export type SummaryContent =
    | ChartContent
    | DashboardContent
    | SpaceContent
    | DocumentContentItem
    | DataAppContent;



export type ApiContentResponse = {
    status: 'ok';
    results: KnexPaginatedData<SummaryContent[]>;
};

export type ApiChartContentResponse = {
    status: 'ok';
    results: KnexPaginatedData<ChartContent[]>;
};

export type ContentActionMove = {
    type: 'move';
    targetSpaceUuid: string | null;
};

export type ContentActionDelete = {
    type: 'delete';
};

type ItemPayload =
    | {
          uuid: string;
          contentType: ContentType.CHART;
          source: ChartSourceType;
      }
    | {
          uuid: string;
          contentType: ContentType.DASHBOARD;
      }
    | {
          uuid: string;
          contentType: ContentType.SPACE;
      }
    | {
          uuid: string;
          contentType: ContentType.DATA_APP;
      }
    | {
          uuid: string;
          contentType: ContentType.DOCUMENT;
      };

export type ContentAction = ContentActionMove | ContentActionDelete;

export type ApiContentActionBody<T extends ContentAction = ContentAction> = {
    item: ItemPayload;
    action: T;
};

export type ApiContentBulkActionBody<T extends ContentAction = ContentAction> =
    {
        content: ItemPayload[];
        action: T;
    };

export type ContentBulkDeleteSkippedItem = {
    uuid: string;
    contentType: ContentType;
    reason: string;
};

export type ContentBulkDeleteResults = {
    deletedCount: number;
    skipped: ContentBulkDeleteSkippedItem[];
};

export type ApiContentBulkDeleteResponse = {
    status: 'ok';
    results: ContentBulkDeleteResults;
};

export interface BulkActionable<Tx extends unknown> {
    moveToSpace: (
        user: SessionUser,
        args: {
            projectUuid: string;
            itemUuid: string;
            targetSpaceUuid: string | null;
        },
        options?: {
            tx?: Tx;
            checkForAccess?: boolean;
            trackEvent?: boolean;
        },
    ) => Promise<void>;
}
