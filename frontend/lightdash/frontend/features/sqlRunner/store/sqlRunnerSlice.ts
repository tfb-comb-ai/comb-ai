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

export enum EditorTabs {
    SQL = 'SQL',
    VISUALIZATION = 'Chart',
}
export enum SidebarTabs {
    TABLES = 'tables',
    VISUALIZATION = 'visualization',
}
export const clearParameterValues = inertAction;
export const compareSqlQueries = inertAction;
export const initialState = inertAction;
export const resetState = inertAction;
export const selectActiveChartType = inertAction;
export const selectActiveEditorTab = inertAction;
export const selectFetchResultsOnLoad = inertAction;
export const selectLimit = inertAction;
export const selectParameterValues = inertAction;
export const selectProjectUuid = inertAction;
export const selectQueryUuid = inertAction;
export const selectResultsTableConfig = inertAction;
export const selectSavedSqlChart = inertAction;
export const selectSql = inertAction;
export const selectSqlQueryResults = inertAction;
export const selectSqlRunnerResultsRunner = inertAction;
export const setActiveEditorTab = inertAction;
export const setEditorHighlightError = inertAction;
export const setFetchResultsOnLoad = inertAction;
export const setMode = inertAction;
export const setParameterValues = inertAction;
export const setProjectUuid = inertAction;
export const setQuoteChar = inertAction;
export const setSavedChartData = inertAction;
export const setSelectedChartType = inertAction;
export const setSql = inertAction;
export const setSqlLimit = inertAction;
export const setState = inertAction;
export const setWarehouseConnectionType = inertAction;
export const sqlRunnerSlice = inertSlice;
export const toggleActiveTable = inertAction;
export const toggleModal = inertAction;
export const updateName = inertAction;
export const updateParameterValue = inertAction;
