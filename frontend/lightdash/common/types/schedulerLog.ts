// @ts-nocheck
import { type AnyType } from './any';
import { type ApiSuccess } from './api/success';
import { type KnexPaginatedData } from './knex-paginate';
import {
    type SchedulerAndTargets,
    type SchedulerFormat,
    type SchedulerJobStatus,
} from './scheduler';
import { type SchedulerTaskName } from './schedulerTaskList';

export type SchedulerTargetType =
    | 'email'
    | 'slack'
    | 'gsheets'
    | 'msteams'
    | 'googlechat';

export enum SchedulerResourceType {
    CHART = 'chart',
    DASHBOARD = 'dashboard',
    SQL_CHART = 'sqlChart',
    APP = 'app',
}


export enum PartialFailureType {
    MISSING_TARGETS = 'missing_targets',
    DASHBOARD_CHART = 'dashboard_chart',
    DASHBOARD_SQL_CHART = 'dashboard_sql_chart',
    AI_AUGMENTATION = 'ai_augmentation',
    APP_QUERY = 'app_query',
    APP_QUERY_MISSING = 'app_query_missing',
    APP_CAPTURE_OVERFLOW = 'app_capture_overflow',
}

export type DashboardChartPartialFailure = {
    type: PartialFailureType.DASHBOARD_CHART;
    chartUuid: string;
    chartName: string;
    tileUuid: string;
    error: string;
};

export type DashboardSqlChartPartialFailure = {
    type: PartialFailureType.DASHBOARD_SQL_CHART;
    savedSqlUuid: string;
    chartName: string;
    tileUuid: string;
    error: string;
};

export type MissingTargetsPartialFailure = {
    type: PartialFailureType.MISSING_TARGETS;
};



export type AiAugmentationPartialFailure = {
    type: PartialFailureType.AI_AUGMENTATION;
    error: string;
};





export type AppQueryPartialFailure = {
    type: PartialFailureType.APP_QUERY;
    stage: 'render' | 'download' | 'rerun';
    captureKey: string;
    label: string;
    error: string;
};


export type AppQueryMissingPartialFailure = {
    type: PartialFailureType.APP_QUERY_MISSING;
    captureKey: string;
    label: string;
};


export type AppCaptureOverflowPartialFailure = {
    type: PartialFailureType.APP_CAPTURE_OVERFLOW;
    droppedCount: number;
};


export type PartialFailure =
    | DashboardChartPartialFailure
    | DashboardSqlChartPartialFailure
    | MissingTargetsPartialFailure
    | AiAugmentationPartialFailure
    | AppQueryPartialFailure
    | AppQueryMissingPartialFailure
    | AppCaptureOverflowPartialFailure;






export enum ThresholdStatus {
    MET = 'met',
    NOT_MET = 'not_met',
}

export type SchedulerDetails = {
    projectUuid?: string;
    organizationUuid?: string;
    createdByUserUuid?: string;

    partialFailures?: PartialFailure[];

    thresholdStatus?: ThresholdStatus;
    [key: string]: AnyType;
};

type BaseSchedulerLog = {
    jobId: string;
    task: SchedulerTaskName;
    status: SchedulerJobStatus;
    scheduledTime: Date;
    createdAt: Date;
};

export type SchedulerLog = BaseSchedulerLog & {
    schedulerUuid?: string;
    jobGroup?: string;
    target?: string;
    targetType?: SchedulerTargetType;
    details: SchedulerDetails;
};

export type CreateSchedulerLog = Omit<SchedulerLog, 'createdAt'>;

export type SchedulerWithLogs = {
    schedulers: SchedulerAndTargets[];
    users: { firstName: string; lastName: string; userUuid: string }[];
    charts: { name: string; savedChartUuid: string }[];
    dashboards: { name: string; dashboardUuid: string }[];
    logs: SchedulerLog[];
};

export type ApiSchedulerLogsResponse = ApiSuccess<
    KnexPaginatedData<SchedulerWithLogs>
>;



export enum SchedulerRunStatus {
    COMPLETED = 'completed',
    PARTIAL_FAILURE = 'partial_failure',
    FAILED = 'failed',
    RUNNING = 'running',
    SCHEDULED = 'scheduled',
}

export type LogCounts = {
    total: number;
    scheduled: number;
    started: number;
    completed: number;
    error: number;
};

export type SchedulerRun = {
    runId: string;
    schedulerUuid: string;
    schedulerName: string;
    scheduledTime: Date;
    status: SchedulerJobStatus;
    runStatus: SchedulerRunStatus;
    createdAt: Date;
    details: Record<string, AnyType> | null;
    logCounts: LogCounts;

    resourceType: SchedulerResourceType;
    resourceUuid: string;
    resourceName: string;
    createdByUserUuid: string;
    createdByUserName: string;
    format: SchedulerFormat;
};

export type ApiSchedulerRunsResponse = ApiSuccess<
    KnexPaginatedData<SchedulerRun[]>
>;



export type SchedulerRunLog = BaseSchedulerLog & {
    jobGroup: string;
    target: string | null;
    targetType: SchedulerTargetType | null;
    details: SchedulerDetails | null;
    isParent: boolean;
};

export type SchedulerRunLogsResponse = {
    runId: string;
    schedulerUuid: string;
    schedulerName: string;
    scheduledTime: Date;
    logs: SchedulerRunLog[];

    resourceType: SchedulerResourceType;
    resourceUuid: string;
    resourceName: string;
    createdByUserUuid: string;
    createdByUserName: string;
};

export type ApiSchedulerRunLogsResponse = ApiSuccess<SchedulerRunLogsResponse>;
