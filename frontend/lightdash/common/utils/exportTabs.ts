// @ts-nocheck
import { type DashboardTab } from '../types/dashboard';





export const resolveExportTabs = (
    tabs: DashboardTab[],
    selectedTabs: string[] | null,
): DashboardTab[] => {
    const ordered = [...tabs].sort((a, b) => a.order - b.order);
    if (selectedTabs === null) return ordered.filter((t) => !t.hidden);
    return ordered.filter((t) => selectedTabs.includes(t.uuid));
};






export const sortTilesByDashboardOrder = <
    T extends { tabUuid?: string | null; x: number; y: number },
>(
    tiles: T[],
    tabs: DashboardTab[],
): T[] => {
    const tabPositions = new Map(
        [...tabs]
            .sort((a, b) => a.order - b.order)
            .map((t, index) => [t.uuid, index]),
    );
    const position = (tile: T): number =>
        (tile.tabUuid ? tabPositions.get(tile.tabUuid) : undefined) ?? 0;
    return [...tiles].sort(
        (a, b) => position(a) - position(b) || a.y - b.y || a.x - b.x,
    );
};








export const getPagedExportOrphanHomeTabUuid = (
    resolvedTabUuids: string[],
): string | null => resolvedTabUuids[0] ?? null;








export const isTileInPagedExport = (
    tile: { tabUuid?: string | null },
    resolvedTabUuids: string[],
): boolean =>
    tile.tabUuid
        ? resolvedTabUuids.includes(tile.tabUuid)
        : getPagedExportOrphanHomeTabUuid(resolvedTabUuids) !== null;
