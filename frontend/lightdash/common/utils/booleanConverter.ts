// @ts-nocheck








export function convertToBooleanValue(value: unknown): boolean {

    if (typeof value === 'boolean') {
        return value;
    }


    if (typeof value === 'string') {
        const trimmedValue = value.trim().toLowerCase();
        if (trimmedValue === 'false') {
            return false;
        }
        if (trimmedValue === 'true') {
            return true;
        }
    }


    return !!value;
}
