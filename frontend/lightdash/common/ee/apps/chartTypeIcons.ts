// @ts-nocheck
import { z } from 'zod';








export const CHART_TYPE_ICONS = [

    'chart-bar',
    'chart-histogram',
    'chart-line',
    'chart-area',
    'chart-area-line',
    'chart-arrows',
    'chart-arrows-vertical',
    'chart-candle',
    'chart-infographic',

    'chart-dots',
    'chart-dots-2',
    'chart-bubble',
    'chart-scatter-3d',
    'chart-grid-dots',

    'chart-pie',
    'chart-pie-2',
    'chart-donut',
    'chart-donut-2',
    'chart-arcs',
    'chart-circles',
    'chart-radar',
    'chart-treemap',
    'chart-sankey',

    'hierarchy',
    'hierarchy-2',
    'binary-tree',
    'sitemap',
    'topology-star',
    'network',
    'git-branch',
    'git-merge',
    'arrows-split',

    'map',
    'world',
    'timeline',
    'calendar',
    'clock',

    'table',
    'layout-grid',
    'layout-kanban',
    'list',
    'grid-dots',
    'number',
    'square-number-1',
    'percentage',
    'trending-up',
    'trending-down',
    'gauge',
    'target',
    'activity',
    'wave-sine',
    'filter',
    'stack',
    'puzzle',
] as const;

export type ChartTypeIcon = (typeof CHART_TYPE_ICONS)[number];

export const chartTypeIconSchema = z.enum(CHART_TYPE_ICONS);

export const isChartTypeIcon = (value: unknown): value is ChartTypeIcon =>
    typeof value === 'string' &&
    (CHART_TYPE_ICONS as readonly string[]).includes(value);
