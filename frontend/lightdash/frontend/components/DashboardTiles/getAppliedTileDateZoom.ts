// @ts-nocheck
import { type DateZoom } from '@lightdash/common';

export type AppliedTileDateZoomArgs = {
    tileUuid: string;
    tilesWithDateZoomApplied: Set<string> | undefined;
    dateZoom: DateZoom | undefined;
    dateDimension: { table: string; name: string } | undefined;
};









export const getAppliedTileDateZoom = ({
    tileUuid,
    tilesWithDateZoomApplied,
    dateZoom,
    dateDimension,
}: AppliedTileDateZoomArgs): DateZoom | undefined => {
    if (!dateZoom) return undefined;
    const xAxisFieldId =
        dateZoom.xAxisFieldId ??
        (dateDimension
            ? `${dateDimension.table}_${dateDimension.name}`
            : undefined);
    if (!xAxisFieldId) return dateZoom;
    return tilesWithDateZoomApplied?.has(tileUuid)
        ? { ...dateZoom, xAxisFieldId }
        : { granularity: dateZoom.granularity };
};
