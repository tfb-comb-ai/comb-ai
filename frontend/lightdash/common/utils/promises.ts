// @ts-nocheck

export const isFulfilled = <T>(
    input: PromiseSettledResult<T>,
): input is PromiseFulfilledResult<T> => input.status === 'fulfilled';
export const isRejected = (
    input: PromiseSettledResult<unknown>,
): input is PromiseRejectedResult => input.status === 'rejected';

export const getFulfilledValues = <T>(
    results: PromiseSettledResult<T>[],
): T[] => results.filter(isFulfilled).map((result) => result.value);
