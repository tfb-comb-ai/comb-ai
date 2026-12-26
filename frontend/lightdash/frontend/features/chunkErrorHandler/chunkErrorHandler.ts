// @ts-nocheck
const CHUNK_ERROR_RELOAD_KEY = 'lightdash-chunk-error-reload';
const RELOAD_COOLDOWN_MS = 60_000;

export class RouteChunkLoadError extends Error {
    routeModule: string;

    constructor(routeModule: string) {
        super(`Route chunk failed to load: ${routeModule}`);
        this.name = 'RouteChunkLoadError';
        this.routeModule = routeModule;
    }
}

const CHUNK_ERROR_MESSAGES = [
    'Failed to fetch dynamically imported module',
    'error loading dynamically imported module',
    'Importing a module script failed',
    'Failed to load module script',
    'Unable to preload CSS',

    "Cannot destructure property 'default' of '(intermediate value)' as it is undefined",
];

let isChunkLoadErrorHandlerInstalled = false;

export const isChunkLoadError = (message: string): boolean => {
    const normalizedMessage = message.toLowerCase();
    return CHUNK_ERROR_MESSAGES.some((chunkErrorMessage) =>
        normalizedMessage.includes(chunkErrorMessage.toLowerCase()),
    );
};

export const isChunkLoadErrorObject = (error: unknown): boolean => {
    if (error instanceof RouteChunkLoadError) {
        return true;
    }
    if (error instanceof Error) {
        return isChunkLoadError(error.message);
    }
    return false;
};





export const hasRecentChunkReload = (): boolean => {
    try {
        const reloadTimestamp = sessionStorage.getItem(CHUNK_ERROR_RELOAD_KEY);
        if (!reloadTimestamp) {
            return false;
        }

        const reloadTime = parseInt(reloadTimestamp, 10);

        if (isNaN(reloadTime) || Date.now() - reloadTime > RELOAD_COOLDOWN_MS) {
            sessionStorage.removeItem(CHUNK_ERROR_RELOAD_KEY);
            return false;
        }

        return true;
    } catch {


        return true;
    }
};





export const triggerChunkErrorReload = (): void => {
    try {
        sessionStorage.setItem(CHUNK_ERROR_RELOAD_KEY, Date.now().toString());
    } catch {


    }
    window.location.reload();
};

const reloadOnceForChunkError = (): boolean => {
    if (hasRecentChunkReload()) {
        return false;
    }

    triggerChunkErrorReload();
    return true;
};

export const installChunkLoadErrorHandler = (): void => {
    if (typeof window === 'undefined' || isChunkLoadErrorHandlerInstalled) {
        return;
    }

    isChunkLoadErrorHandlerInstalled = true;

    window.addEventListener('vite:preloadError', (event) => {
        if (reloadOnceForChunkError()) {
            event.preventDefault();
        }
    });

    window.addEventListener('unhandledrejection', (event) => {
        if (!isChunkLoadErrorObject(event.reason)) {
            return;
        }

        if (reloadOnceForChunkError()) {
            event.preventDefault();
        }
    });
};
