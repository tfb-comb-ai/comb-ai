// @ts-nocheck
import { type InlineError } from './explore';
import { type ModelRequiredFilterRule } from './filter';
import type { DefaultTimeDimension } from './timeFrames';

export enum OrderFieldsByStrategy {
    LABEL = 'LABEL',
    INDEX = 'INDEX',
}

export type GroupType = {
    label: string;
    description?: string;
};

export type FieldGroupType = {
    label: string;
    description?: string;
    aiHint?: string | string[];
};







export type NestedTableProvenance = {
    parentTable: string;
    columnPath: string;
    elementSql: string;
    offsetSql: string;

    joinCondition: string | null;
};

export type TableBase = {
    name: string;
    label: string;
    originalName?: string;
    canonicalName?: string;
    description?: string;





    database: string;



    schema: string;
    sqlTable: string;

    nestedFrom?: NestedTableProvenance;
    primaryKey?: string[];
    orderFieldsBy?: OrderFieldsByStrategy;
    groupLabel?: string;
    sqlWhere?: string;
    requiredFilters?: ModelRequiredFilterRule[];
    hidden?: boolean;
    requiredAttributes?: Record<string, string | string[]>;
    anyAttributes?: Record<string, string | string[]>;
    groupDetails?: Record<string, FieldGroupType>;
    defaultTimeDimension?: DefaultTimeDimension;
    defaultShowUnderlyingValues?: string[];
    aiHint?: string | string[];
    warnings?: InlineError[];
    dbtPackageName?: string;
    dbtSourceUuid?: string;
    ymlPath?: string;
    sqlPath?: string;
};
