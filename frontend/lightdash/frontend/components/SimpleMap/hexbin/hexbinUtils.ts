// @ts-nocheck
import {
    cellToBoundary,
    cellToLatLng,
    gridDisk,
    latLngToCell,
    polygonToCells,
} from 'h3-js';
import type { ScatterPoint } from '../../../hooks/leaflet/useLeafletMapConfig';







const MAX_EMPTY_CELLS_PER_VIEWPORT = 10_000;

export const MAX_HEXBIN_POINTS = 50_000;

export type LatLng = [number, number];

export type HexBin = {
    h3Index: string;
    count: number;


    sum: number | null;

    min: number | null;

    max: number | null;

    avg: number | null;





    rings: LatLng[][];

    centroid: LatLng;
};







const unwrapRing = (ring: LatLng[]): LatLng[] => {
    if (ring.length < 2) return ring;
    const result: LatLng[] = [ring[0]];
    let prevLng = ring[0][1];
    for (let i = 1; i < ring.length; i++) {
        let [lat, lng] = ring[i];
        while (lng - prevLng > 180) lng -= 360;
        while (lng - prevLng < -180) lng += 360;
        result.push([lat, lng]);
        prevLng = lng;
    }
    return result;
};






export const splitAntimeridianRing = (ring: LatLng[]): LatLng[][] => {
    const unwrapped = unwrapRing(ring);
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const [, lng] of unwrapped) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
    }
    if (minLng >= -180 && maxLng <= 180) {
        return [unwrapped];
    }


    const shift = maxLng > 180 ? -360 : 360;
    const shifted: LatLng[] = unwrapped.map(([lat, lng]) => [lat, lng + shift]);
    return [unwrapped, shifted];
};

export type HexbinResult = {
    bins: HexBin[];
    truncated: boolean;
    totalPoints: number;
};

export type ComputeHexbinsOptions = {


    includeEmptyNeighbors?: boolean;
};

export const computeHexbinsWithMeta = (
    points: ScatterPoint[],
    resolution: number,
    options: ComputeHexbinsOptions = {},
): HexbinResult => {
    const truncated = points.length > MAX_HEXBIN_POINTS;
    const usedPoints = truncated ? points.slice(0, MAX_HEXBIN_POINTS) : points;

    type Agg = {
        count: number;
        sum: number;
        min: number;
        max: number;
        numericCount: number;
    };
    const indexMap = new Map<string, Agg>();

    for (const p of usedPoints) {
        const idx = latLngToCell(p.lat, p.lon, resolution);
        const entry = indexMap.get(idx);
        const isNumeric = p.value !== null && !Number.isNaN(p.value);
        const v = isNumeric ? (p.value as number) : 0;
        if (entry) {
            entry.count += 1;
            if (isNumeric) {
                entry.sum += v;
                entry.numericCount += 1;
                if (v < entry.min) entry.min = v;
                if (v > entry.max) entry.max = v;
            }
        } else {
            indexMap.set(idx, {
                count: 1,
                sum: isNumeric ? v : 0,
                min: isNumeric ? v : Infinity,
                max: isNumeric ? v : -Infinity,
                numericCount: isNumeric ? 1 : 0,
            });
        }
    }

    const bins: HexBin[] = [];
    for (const [h3Index, agg] of indexMap) {
        const rawBoundary = cellToBoundary(h3Index) as LatLng[];
        const hasNumeric = agg.numericCount > 0;
        bins.push({
            h3Index,
            count: agg.count,
            sum: hasNumeric ? agg.sum : null,
            min: hasNumeric ? agg.min : null,
            max: hasNumeric ? agg.max : null,
            avg: hasNumeric ? agg.sum / agg.numericCount : null,
            rings: splitAntimeridianRing(rawBoundary),
            centroid: cellToLatLng(h3Index) as LatLng,
        });
    }

    if (options.includeEmptyNeighbors) {
        bins.push(...computeEmptyNeighbors(bins));
    }

    return { bins, truncated, totalPoints: points.length };
};







const computeEmptyNeighbors = (populatedBins: HexBin[]): HexBin[] => {
    const populated = new Set(populatedBins.map((b) => b.h3Index));
    const seenEmpty = new Set<string>();
    const empties: HexBin[] = [];
    for (const h3Index of populated) {
        for (const neighbor of gridDisk(h3Index, 1)) {
            if (populated.has(neighbor) || seenEmpty.has(neighbor)) continue;
            seenEmpty.add(neighbor);
            empties.push(emptyBinFor(neighbor));
        }
    }
    return empties;
};



export type ViewportBounds = {

    south: number;

    west: number;

    north: number;

    east: number;
};


const emptyBinFor = (h3Index: string): HexBin => ({
    h3Index,
    count: 0,
    sum: null,
    min: null,
    max: null,
    avg: null,
    rings: splitAntimeridianRing(cellToBoundary(h3Index) as LatLng[]),
    centroid: cellToLatLng(h3Index) as LatLng,
});





const rectRing = (
    south: number,
    west: number,
    north: number,
    east: number,
): LatLng[] => [
    [south, west],
    [south, east],
    [north, east],
    [north, west],
    [south, west],
];








const cellsInViewport = (
    south: number,
    west: number,
    north: number,
    east: number,
    resolution: number,
): string[] => {
    const lngSpan = east - west;
    if (lngSpan <= 180) {
        return polygonToCells(rectRing(south, west, north, east), resolution);
    }
    const mid = west + lngSpan / 2;
    const a = polygonToCells(rectRing(south, west, north, mid), resolution);
    const b = polygonToCells(rectRing(south, mid, north, east), resolution);
    return Array.from(new Set([...a, ...b]));
};







export const computeViewportEmptyBins = (
    bounds: ViewportBounds,
    resolution: number,
    populated: ReadonlySet<string>,
): HexBin[] => {




    const south = Math.max(bounds.south, -85);
    const north = Math.min(bounds.north, 85);
    const west = Math.max(bounds.west, -180);
    const east = Math.min(bounds.east, 180);
    if (south >= north || west >= east) return [];

    const baseCells = cellsInViewport(south, west, north, east, resolution);
    if (baseCells.length > MAX_EMPTY_CELLS_PER_VIEWPORT) {
        return [];
    }




    const expanded = new Set<string>(baseCells);
    for (const cell of baseCells) {
        for (const neighbor of gridDisk(cell, 1)) {
            expanded.add(neighbor);
        }
    }

    const empties: HexBin[] = [];
    for (const cell of expanded) {
        if (populated.has(cell)) continue;
        empties.push(emptyBinFor(cell));
    }
    return empties;
};


export const computeHexbins = (
    points: ScatterPoint[],
    resolution: number,
): HexBin[] => computeHexbinsWithMeta(points, resolution).bins;
