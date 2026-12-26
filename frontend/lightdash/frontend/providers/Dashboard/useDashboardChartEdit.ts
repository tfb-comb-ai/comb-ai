// @ts-nocheck
import { type SavedChart } from '@lightdash/common';
import { createContext, useContext } from 'react';


export const DashboardChartEditContext = createContext<
    ((chart: SavedChart) => void) | undefined
>(undefined);

export const useDashboardChartEdit = ():
    | ((chart: SavedChart) => void)
    | undefined => useContext(DashboardChartEditContext);
