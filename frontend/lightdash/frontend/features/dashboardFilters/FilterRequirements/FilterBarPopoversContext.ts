// @ts-nocheck
import { createContext } from 'react';

export type FilterBarPopoversState = {
    isRulesPopoverOpen: boolean;
    openRulesPopover: () => void;
    closeRulesPopover: () => void;
};





export const FilterBarPopoversContext =
    createContext<FilterBarPopoversState | null>(null);
