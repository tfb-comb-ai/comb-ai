// @ts-nocheck
import {
    convertItemTypeToDimensionType,
    DimensionType,
    getItemLabelWithoutTableName,
    isDimension,
    type CustomDimension,
    type Dimension,
} from '@lightdash/common';

export type JoinFieldCandidate = Dimension | CustomDimension;

const normalize = (value: string) =>
    value.toLocaleLowerCase().replace(/[^a-z0-9]/g, '');

const isTemporal = (type: DimensionType) =>
    type === DimensionType.DATE || type === DimensionType.TIMESTAMP;

const grainOf = (item: JoinFieldCandidate) =>
    isDimension(item) ? (item.timeInterval ?? null) : null;






const isJoinableWith = (
    candidate: JoinFieldCandidate,
    counterpart: JoinFieldCandidate,
): boolean => {
    const candidateType = convertItemTypeToDimensionType(candidate);
    const counterpartType = convertItemTypeToDimensionType(counterpart);
    if (isTemporal(candidateType) !== isTemporal(counterpartType)) {
        return false;
    }
    if (isTemporal(candidateType)) {

        return grainOf(candidate) === grainOf(counterpart);
    }
    return candidateType === counterpartType;
};






const scoreJoinCandidate = (
    candidate: JoinFieldCandidate,
    counterpart: JoinFieldCandidate,
): number => {
    const sameName = normalize(candidate.name) === normalize(counterpart.name);
    const sameLabel =
        normalize(getItemLabelWithoutTableName(candidate)) ===
        normalize(getItemLabelWithoutTableName(counterpart));
    const identifier = /(^|_)id$|(^|_)key$/i.test(candidate.name);
    return (
        (sameName ? 6 : 0) +
        (sameLabel ? 4 : 0) +
        (sameName || sameLabel ? (identifier ? 2 : 0) : 0)
    );
};

export type RankedJoinFieldCandidates<T extends JoinFieldCandidate> = {

    suggested: T[];

    incompatible: T[];
};






export const rankJoinFieldCandidates = <T extends JoinFieldCandidate>(
    candidates: T[],
    counterpart: JoinFieldCandidate | undefined,
): RankedJoinFieldCandidates<T> => {
    if (!counterpart) return { suggested: [], incompatible: [] };
    const scored = candidates.map((candidate) => ({
        candidate,
        score: isJoinableWith(candidate, counterpart)
            ? scoreJoinCandidate(candidate, counterpart)
            : null,
    }));
    return {
        suggested: scored
            .filter(({ score }) => score !== null && score > 0)
            .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
            .map(({ candidate }) => candidate),
        incompatible: scored
            .filter(({ score }) => score === null)
            .map(({ candidate }) => candidate),
    };
};
