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

export const invalidateDataAppVisualizationOnReady = inertFunction;
export const mergePolledVersions = inertFunction;
export const useAppBuildPoller = inertHook;
