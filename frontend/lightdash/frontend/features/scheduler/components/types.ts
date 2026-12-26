// @ts-nocheck
import { SchedulerFormat, type ThresholdOptions } from '@lightdash/common';

export enum Limit {
    TABLE = 'table',
    ALL = 'all',
    CUSTOM = 'custom',
}


export const DELIVERY_FORMATS = [
    SchedulerFormat.CSV,
    SchedulerFormat.XLSX,
    SchedulerFormat.IMAGE,
    SchedulerFormat.PDF,
];

export const DEFAULT_AI_AUGMENTATION_PROMPT =
    'Summarise this delivery and call out any notable changes or trends.';



export type SchedulerDeliveryType = 'scheduled' | 'alert';

export const getSchedulerDeliveryType = (scheduler: {
    thresholds?: ThresholdOptions[];
}): SchedulerDeliveryType =>
    (scheduler.thresholds?.length ?? 0) > 0 ? 'alert' : 'scheduled';

export enum Values {
    FORMATTED = 'formatted',
    RAW = 'raw',
}

export enum SlackStates {
    LOADING,
    SUCCESS,
    NO_SLACK,
    MISSING_SCOPES,
}
