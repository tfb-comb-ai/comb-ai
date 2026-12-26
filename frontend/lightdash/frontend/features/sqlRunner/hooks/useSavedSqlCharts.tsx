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

export const fetchEmbedDashboardSqlChartTile = inertFunction;
export const fetchSavedSqlChart = inertFunction;
export const useCreateSqlChartMutation = inertHook;
export const useDeleteSqlChartMutation = inertHook;
export const usePromoteSqlChartDiffMutation = inertHook;
export const usePromoteSqlChartMutation = inertHook;
export const useSavedSqlChart = inertHook;
export const useUpdateSqlChartMutation = inertHook;
