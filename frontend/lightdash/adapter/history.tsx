"use client";
/* SHUZI-PATCH
 */
import { useMemo, useRef } from "react";
import { getItemLabelWithoutTableName, getItemMap } from "@lightdash/common";
import { UndoControls } from "@/components/undo-controls";
import { useEditorShortcuts } from "@/lib/editor-shortcuts";
import { useUndoHistory } from "@/lib/use-undo-history";
import {
  explorerActions,
  selectTableName,
  selectUnsavedChartVersion,
  useExplorerDispatch,
  useExplorerSelector,
  useExplorerStore,
} from "../frontend/features/explorer/store";
import { useExplore } from "../frontend/hooks/useExplore";
import useDashboardContext from "../frontend/providers/Dashboard/useDashboardContext";
import { describeChartChange, describeDashboardChange } from "./history-labels";


const SETTLE_MS = 800;


function useShellRoot() {
  const anchor = useRef<HTMLSpanElement>(null);
  const root = useMemo(
    () => ({
      get current() {
        return anchor.current?.closest<HTMLElement>(".lightdash-root") ?? null;
      },
    }),
    [],
  );
  return { anchor, root };
}

export function ExplorerHistoryControls() {
  const version = useExplorerSelector(selectUnsavedChartVersion);
  const tableName = useExplorerSelector(selectTableName);
  const store = useExplorerStore();
  const dispatch = useExplorerDispatch();
  const { data: explore } = useExplore(tableName);
  const { anchor, root } = useShellRoot();
  const api = useUndoHistory({
    value: version,

    apply: (next) =>
      dispatch(explorerActions.reset({ ...store.getState().explorer, unsavedChartVersion: next })),
    describe: (before, after) => {
      const q = after.metricQuery;
      const items = explore
        ? getItemMap(explore, q.additionalMetrics, q.tableCalculations, q.customDimensions)
        : {};
      return describeChartChange(before, after, (id) =>
        items[id] ? getItemLabelWithoutTableName(items[id]) : id,
      );
    },
    resetKey: tableName,
    settle: SETTLE_MS,
  });
  useEditorShortcuts(root, { undo: api.undo, redo: api.redo });
  return (
    <span ref={anchor} className="contents">
      <UndoControls api={api} />
    </span>
  );
}

export function DashboardHistoryControls() {
  const dashboardUuid = useDashboardContext((c) => c.dashboard?.uuid);
  const tiles = useDashboardContext((c) => c.dashboardTiles);
  const filters = useDashboardContext((c) => c.dashboardFilters);
  const tabs = useDashboardContext((c) => c.dashboardTabs);
  const setTiles = useDashboardContext((c) => c.setDashboardTiles);
  const setFilters = useDashboardContext((c) => c.setDashboardFilters);
  const setTabs = useDashboardContext((c) => c.setDashboardTabs);
  const tilesChanged = useDashboardContext((c) => c.setHaveTilesChanged);
  const filtersChanged = useDashboardContext((c) => c.setHaveFiltersChanged);
  const tabsChanged = useDashboardContext((c) => c.setHaveTabsChanged);
  const { anchor, root } = useShellRoot();
  const value = useMemo(() => ({ tiles, filters, tabs }), [tiles, filters, tabs]);
  const api = useUndoHistory({
    value,
    apply: (next) => {
      setTiles(next.tiles);
      setFilters(next.filters);
      setTabs(next.tabs);

      tilesChanged(true);
      filtersChanged(true);
      tabsChanged(true);
    },
    describe: describeDashboardChange,
    resetKey: dashboardUuid,
    settle: SETTLE_MS,
  });
  useEditorShortcuts(root, { undo: api.undo, redo: api.redo });
  return (
    <span ref={anchor} className="contents">
      <UndoControls api={api} />
    </span>
  );
}
