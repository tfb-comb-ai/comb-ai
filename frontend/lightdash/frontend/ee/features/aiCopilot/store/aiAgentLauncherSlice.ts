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

export const aiAgentLauncherSlice = inertSlice;
export const closePanel = inertAction;
export const dockItemRemoved = inertAction;
export const openDefaultAgentPanel = inertAction;
export const openPanel = inertAction;
export const requestDashboardRefresh = inertAction;
export const resetActivePanel = inertAction;
export const setActiveAgent = inertAction;
export const setCurrentDashboard = inertAction;
export const setCurrentDataApp = inertAction;
