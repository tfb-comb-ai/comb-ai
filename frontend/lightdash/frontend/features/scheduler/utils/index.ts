// @ts-nocheck
// SHUZI-SHIM


import {
  inertAction,
  inertComponent,
  inertConstant,
  inertFunction,
  inertHook,
  inertReducer,
  inertSlice,
} from "@/lightdash/adapter/shims/inert";

export enum States {
    LIST,
    CREATE,
    EDIT,
    VIEW_HISTORY,
    VIEW_RUN_DETAILS,
}
export const getSchedulerUuidFromUrlParams = inertFunction;
export const getThresholdUuidFromUrlParams = inertFunction;
export const isSchedulerTypeSync = inertFunction;
