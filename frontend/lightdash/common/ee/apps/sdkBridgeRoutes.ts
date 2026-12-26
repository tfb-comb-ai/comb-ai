// @ts-nocheck











export type AppSdkAllowedRoute = {
    method: 'GET' | 'POST';
    pattern: RegExp;
};

const SCHEDULE_DOWNLOAD_PATTERN =
    /^\/api\/v2\/projects\/[^/]+\/query\/[^/]+\/schedule-download$/;









export const isAppSdkScheduleDownloadRoute = (
    method: string,
    path: string,
): boolean =>
    method.toUpperCase() === 'POST' && SCHEDULE_DOWNLOAD_PATTERN.test(path);

export const APP_SDK_ALLOWED_ROUTES: AppSdkAllowedRoute[] = [

    {
        method: 'POST',
        pattern: /^\/api\/v2\/projects\/[^/]+\/query\/metric-query$/,
    },

    {
        method: 'POST',
        pattern: /^\/api\/v2\/projects\/[^/]+\/query\/chart$/,
    },

    {
        method: 'POST',
        pattern: /^\/api\/v2\/projects\/[^/]+\/query\/underlying-data$/,
    },

    {
        method: 'GET',
        pattern: /^\/api\/v2\/projects\/[^/]+\/query\/[^/]+$/,
    },

    {
        method: 'POST',
        pattern: SCHEDULE_DOWNLOAD_PATTERN,
    },

    {
        method: 'GET',
        pattern: /^\/api\/v1\/schedulers\/job\/[^/]+\/status$/,
    },

    {
        method: 'POST',
        pattern: /^\/api\/v2\/projects\/[^/]+\/apps\/[^/]+\/analysis\/prompt$/,
    },

    { method: 'GET', pattern: /^\/api\/v1\/user$/ },
];

export const isAllowedAppSdkRoute = (method: string, path: string): boolean =>
    APP_SDK_ALLOWED_ROUTES.some(
        (route) =>
            route.method === method.toUpperCase() && route.pattern.test(path),
    );






export const extractAppSdkRouteProjectUuid = (path: string): string | null => {
    const match = path.match(/^\/api\/v2\/projects\/([^/]+)\//);
    return match ? match[1] : null;
};
