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

export const MAX_APP_FILE_SIZE = inertConstant;
export const getAppFileSizeError = inertFunction;
export const getAppFileValidationError = inertFunction;
export const isSupportedAppImage = inertFunction;
