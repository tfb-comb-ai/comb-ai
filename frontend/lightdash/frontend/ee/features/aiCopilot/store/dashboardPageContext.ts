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

export const addActiveTabToDashboardRuntimeOverrides = inertFunction;
export const getCurrentDashboardOptimisticContext = inertFunction;
export const getCurrentDashboardPromptContext = inertFunction;
export const getDashboardParametersValuesMap = inertFunction;
export const getLastDashboardContext = inertFunction;
export const getNonDefaultDashboardRuntimeOverrides = inertFunction;
