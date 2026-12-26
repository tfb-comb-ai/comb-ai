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

export const APP_PREVIEW_TOKEN_REFRESH_INTERVAL_MS = inertConstant;
export const APP_PREVIEW_TOKEN_RETRY_INTERVAL_MS = inertConstant;
export const getPreviewTokenRefetchInterval = inertFunction;
export const getVisiblePreviewTokenError = inertFunction;
export const previewTokenQueryOptions = inertFunction;
