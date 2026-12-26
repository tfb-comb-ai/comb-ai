// @ts-nocheck

// eslint-disable-next-line @typescript-eslint/no-unused-vars, no-unused-vars
import type * as rtk from '@reduxjs/toolkit';
import { useDispatch, useSelector, useStore } from 'react-redux';
import type { ExplorerStoreDispatch, ExplorerStoreState } from '.';


export const useExplorerDispatch =
    useDispatch.withTypes<ExplorerStoreDispatch>();
export const useExplorerSelector = useSelector.withTypes<ExplorerStoreState>();


export const useExplorerStore = () => {
    const store = useStore();
    return store as { getState: () => ExplorerStoreState };
};
