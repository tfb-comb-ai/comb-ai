// @ts-nocheck
import type { PartialDeep } from 'type-fest';
import type { ChartAsCodeLanguageMap } from '../../utils/i18n/chartAsCode';
import type { ContentVerificationInfo } from '../contentVerification';
import type { SavedMergeDefinition, SavedMergeQuery } from '../mergeQuery';
import type { MetricQuery } from '../metricQuery';
import type { PromotionChanges } from '../promotion';
import type {
    BigNumberConfig,
    CartesianChartConfig,
    ChartType,
    CustomVisConfig,
    DataAppVizChart,
    FunnelChartConfig,
    GaugeChartConfig,
    MapChartConfig,
    PieChartConfig,
    SankeyChartConfig,
    SavedChart,
    TableChartConfig,
    TreemapChartConfig,
} from '../savedCharts';
import type { SqlChart } from '../sqlRunner';
import type { ContentAsCodeType, FiltersInput } from './core';
import type { ContentAsCodeDirectAccess } from './directAccess';
import type { SpaceAsCode } from './spaces';









export type DataAppVizChartAsCode = Omit<
    DataAppVizChart,
    'dataAppVizUuid' | 'dataAppVizVersion'
> & {
    dataAppVizSlug?: string;
    dataAppVizUuid?: string;





    dataAppVizVersion?: number;
};

export type DataAppVizChartConfigAsCode = {
    type: ChartType.DATA_APP_VIZ;
    config?: DataAppVizChartAsCode;
};







export type ChartAsCodeConfig<CustomChartConfig = DataAppVizChartConfigAsCode> =
    | BigNumberConfig
    | CartesianChartConfig
    | CustomVisConfig
    | PieChartConfig
    | FunnelChartConfig
    | TableChartConfig
    | TreemapChartConfig
    | GaugeChartConfig
    | MapChartConfig
    | SankeyChartConfig
    | CustomChartConfig;




export type ChartAsCode = Omit<
    Pick<
        SavedChart,
        | 'name'
        | 'description'
        | 'tableName'
        | 'metricQuery'
        | 'chartConfig'
        | 'pivotConfig'
        | 'slug'
        | 'parameters'
    >,
    'metricQuery' | 'chartConfig'
> & {
    merge?: SavedMergeDefinition | SavedMergeQuery | null;
    metricQuery: Omit<MetricQuery, 'filters'> & { filters: FiltersInput };
    chartConfig: ChartAsCodeConfig;

    updatedAt?: Date;

    tableConfig?: { columnOrder: string[] };

    dashboardSlug: string | undefined;

    version: number;

    contentType?: ContentAsCodeType.CHART;

    spaceSlug: string;

    downloadedAt?: Date;





    verified?: boolean;

    verification?: ContentVerificationInfo | null;





    access?: ContentAsCodeDirectAccess;
};



export type SqlChartAsCode = Pick<
    SqlChart,
    'name' | 'description' | 'slug' | 'sql' | 'limit' | 'config' | 'chartKind'
> & {
    version: number;
    contentType?: ContentAsCodeType.SQL_CHART;
    spaceSlug: string;
    updatedAt?: Date;
    downloadedAt?: Date;

    access?: ContentAsCodeDirectAccess;
};

export type ApiChartAsCodeListResponse = {
    status: 'ok';
    results: {
        charts: ChartAsCode[];
        languageMap:
            | Array<
                  | PartialDeep<
                        ChartAsCodeLanguageMap,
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

export type ApiChartAsCodeUpsertResponse = {
    status: 'ok';
    results: PromotionChanges;
};

export type ApiSqlChartAsCodeUpsertResponse = {
    status: 'ok';
    results: PromotionChanges;
};

export type ApiSqlChartAsCodeListResponse = {
    status: 'ok';
    results: {
        sqlCharts: SqlChartAsCode[];
        missingIds: string[];
        spaces: SpaceAsCode[];
        total: number;
        offset: number;
    };
};
