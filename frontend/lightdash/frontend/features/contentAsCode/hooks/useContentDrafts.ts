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

export const useContentDraftReview = inertHook;
export const useContentDrafts = inertHook;
export const useDismissDraftMutation = inertHook;
export const useDraftStaleness = inertHook;
export const useRebaseDraftMutation = inertHook;
export const useReopenDraftMutation = inertHook;
export const useWriteBackDraftMutation = inertHook;
