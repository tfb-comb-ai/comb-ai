// @ts-nocheck
import { type Item } from '@lightdash/common';


export type AttachedSavedChart = {
    status: 'running' | 'ready' | 'error';
    chartName: string;
    spaceName: string | null;

    rowCount: number | null;

    columns: Item[];

    ranAt: Date | null;

    message: string | null;
};



export type PreviewSource = 'sample' | 'chart';


export type PickedSavedChart = { uuid: string; name: string };






export type SavedChartSourceControls = {


    sourceIdentity: string | null;
    attached: AttachedSavedChart | null;

    previewSource: PreviewSource;
    setPreviewSource: (source: PreviewSource) => void;


    includeRows: boolean;
    setIncludeRows: (included: boolean) => void;
    attach: (chart: PickedSavedChart) => void;
    detach: () => void;
    viewRows: () => void;
    retry: () => void;
};
