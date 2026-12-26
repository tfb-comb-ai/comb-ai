// @ts-nocheck
import {
    type AnonymousAccount,
    type CreateEmbedJwt,
    type CreateSavedChartVersion,
    type LanguageMap,
    type SavedChart,
    type UiStringKey,
    type UUID,
} from '@lightdash/common';
import { type SdkFilter } from '../../features/embed/EmbedDashboard/types';
import { type ChartSavedAction } from '../../features/embed/events/types';

export const EMBED_KEY = 'lightdash-embed';

export type EmbedTheme = 'light' | 'dark';

export type InMemoryEmbed = {
    projectUuid?: string;
    token?: string;


    dashboardUuid?: string;
};

export type EmbedMode = 'sdk' | 'direct';

export type EmbedExploreChart = SavedChart | CreateSavedChartVersion;

export type EmbedExploreOptions = {
    chart: EmbedExploreChart;
    customSqlProvenanceChartUuid?: UUID;
};

export interface EmbedContext {

    embedToken?: string;

    filters?: SdkFilter[];

    projectUuid?: string;

    content?: CreateEmbedJwt['content'];

    writeActions?: CreateEmbedJwt['writeActions'];

    embedWriteContext?: AnonymousAccount['embedWriteContext'];

    paletteUuid?: string;

    languageMap?: LanguageMap;

    onExplore?: (options: EmbedExploreOptions) => void;

    t: (input: UiStringKey) => string | undefined;

    onBackToDashboard?: () => void;


    onChartSaved?: (chart: SavedChart, action: ChartSavedAction) => void;

    savedChart?: EmbedExploreChart;


    customSqlProvenanceChartUuid?: UUID;

    savedQueryUuid?: string;

    appUuid?: string;

    dashboardUuid?: string;

    mode: EmbedMode;

    theme: EmbedTheme;

    backgroundColor: string | null;

    timezone: string | null;
}
