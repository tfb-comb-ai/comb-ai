
export type apiObject = Record<string, unknown>;
export type apiOptions = Record<string, unknown>;

export const load = (..._args: unknown[]): undefined => undefined;
export const ready = (callback?: () => void): void => callback?.();
export const track = (..._args: unknown[]): undefined => undefined;
export const page = (..._args: unknown[]): undefined => undefined;
export const identify = (..._args: unknown[]): undefined => undefined;
