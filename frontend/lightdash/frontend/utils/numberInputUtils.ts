// @ts-nocheck







export const optionalNumber = (value: number | string): number | undefined =>
    typeof value === 'number' ? value : undefined;






export const handleNumberInputChange =
    (onNumber: (value: number) => void, onClear?: () => void) =>
    (value: number | string): void => {
        if (typeof value === 'number') {
            onNumber(value);
        } else if (value === '') {
            onClear?.();
        }
    };
