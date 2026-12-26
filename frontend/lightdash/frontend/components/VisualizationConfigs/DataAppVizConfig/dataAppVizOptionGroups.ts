// @ts-nocheck
import {
    type DataAppVizConfigOption,
    type DataAppVizPaletteDeclaration,
} from '@lightdash/common';


export const UNGROUPED_OPTIONS_LABEL = 'Display';

export type DataAppVizOptionGroup = {

    id: string;
    label: string;
    options: DataAppVizConfigOption[];

    hasPalette: boolean;
};







export const groupDataAppVizOptions = (
    configOptions: DataAppVizConfigOption[],
    colorPalette: DataAppVizPaletteDeclaration | null,
): DataAppVizOptionGroup[] => {
    const buckets = new Map<string, DataAppVizConfigOption[]>();
    configOptions.forEach((option) => {
        const label = option.group ?? UNGROUPED_OPTIONS_LABEL;
        const existing = buckets.get(label);
        if (existing) existing.push(option);
        else buckets.set(label, [option]);
    });

    const paletteLabel = colorPalette
        ? (colorPalette.group ?? UNGROUPED_OPTIONS_LABEL)
        : null;
    if (paletteLabel !== null && !buckets.has(paletteLabel)) {
        buckets.set(paletteLabel, []);
    }

    return [...buckets.entries()].map(([label, options], index) => ({
        id: `option-group-${index}`,
        label,
        options,
        hasPalette: label === paletteLabel,
    }));
};
