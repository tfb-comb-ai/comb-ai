// @ts-nocheck















export const SCREENSHOT_READY_INDICATOR_ID = 'lightdash-ready-indicator';


















export const SCREENSHOT_PROGRESS_INDICATOR_ID = 'lightdash-screenshot-progress';









export const LOADING_CHART_OVERLAY_CLASS = 'loading_chart_overlay';









export const LOADING_CHART_CLASS = 'loading_chart';









export const MARKDOWN_TILE_CLASS = 'markdown-tile';
















export const DASHBOARD_GRID_CLASS = 'lightdash-dashboard-screenshot-target';











export const EXPORT_TAB_PAGE_CLASS = 'lightdash-export-tab-page';









export const ERROR_BOUNDARY_ID = 'lightdash-error-boundary';










export const LOGIN_PAGE_ID = 'lightdash-login-page';




export const SCREENSHOT_SELECTORS = {

    READY_INDICATOR: `#${SCREENSHOT_READY_INDICATOR_ID}`,

    PROGRESS_INDICATOR: `#${SCREENSHOT_PROGRESS_INDICATOR_ID}`,

    LOADING_OVERLAY: `.${LOADING_CHART_OVERLAY_CLASS}`,

    LOADING_CHART: `.${LOADING_CHART_CLASS}`,

    MARKDOWN_TILE: `.${MARKDOWN_TILE_CLASS}`,

    DASHBOARD_GRID: `.${DASHBOARD_GRID_CLASS}`,

    ERROR_BOUNDARY: `#${ERROR_BOUNDARY_ID}`,

    LOGIN_PAGE: `#${LOGIN_PAGE_ID}`,
} as const;
