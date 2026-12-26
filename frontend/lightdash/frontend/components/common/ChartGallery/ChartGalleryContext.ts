// @ts-nocheck
import { createContext, useContext } from 'react';



export const ChartGalleryContext = createContext(false);

export const useIsInsideChartGallery = () => useContext(ChartGalleryContext);


export const CHART_GALLERY_SIDEBAR_TITLE_ID = 'chart-gallery-sidebar-title';


export const CHART_GALLERY_SEARCH_ID = 'chart-gallery-search';
