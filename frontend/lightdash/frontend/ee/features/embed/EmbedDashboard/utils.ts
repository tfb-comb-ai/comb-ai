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

export const canUseEmbeddedChartBuilder = inertFunction;
export const convertSdkFilterToDashboardFilter = inertFunction;
export const haveSdkFiltersChanged = inertFunction;
export const shouldDeferSdkFilters = inertFunction;
