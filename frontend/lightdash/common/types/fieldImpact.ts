// @ts-nocheck
import type { DBFieldTypes } from './api';










export enum FieldImpactSeverity {
    Breaking = 'breaking',
    Safe = 'safe',
}

export type FieldImpactChart = {
    uuid: string;
    name: string;
    fieldType: DBFieldTypes;
    viewsCount: number;
    spaceUuid: string;
    spaceName: string;

    dashboardUuid: string | null;
    dashboardName: string | null;
};

export type FieldImpactDashboard = {
    uuid: string;
    name: string;

    viaChartName: string;
};

export type FieldImpactDashboardFilter = {
    uuid: string;
    name: string;
};

export type FieldImpactDependentMetric = {
    fieldId: string;
    tableName: string;
    name: string;
};

export type FieldImpactScheduledDelivery = {
    name: string;
    savedChartUuid: string | null;
    dashboardUuid: string | null;
};

export type FieldImpactSummary = {
    charts: number;
    dashboards: number;
    dashboardFilterTargets: number;
    metricTreeDependents: number;
    scheduledDeliveries: number;
};





export type FieldImpactReport = {
    projectUuid: string;
    fieldId: string;

    fieldType: DBFieldTypes | null;
    severity: FieldImpactSeverity;
    summary: FieldImpactSummary;
    charts: FieldImpactChart[];
    dashboards: FieldImpactDashboard[];
    dashboardFilterTargets: FieldImpactDashboardFilter[];
    metricTreeDependents: FieldImpactDependentMetric[];
    scheduledDeliveries: FieldImpactScheduledDelivery[];
};
