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

export const DashboardCommentsPanel = inertComponent;
export const DashboardTileComments = inertComponent;
export const useDashboardCommentsCheck = inertHook;
export const useDashboardCommentsSummary = inertHook;
export const useGetComments = inertHook;
