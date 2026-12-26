// @ts-nocheck
import { isRequestMethod, RequestMethod } from '../types/api';

export const LightdashRequestMethodHeader = 'Lightdash-Request-Method';
export const LightdashVersionHeader = 'Lightdash-Version';
export const LightdashSdkVersionHeader = 'Lightdash-SDK-Version';
export const LightdashBuildHashHeader = 'Lightdash-Build-Hash';
export const LightdashCliVersionHeader = 'Lightdash-CLI-Version';



export const LightdashAppUuidHeader = 'Lightdash-App-Uuid';
export const LightdashAppPreviewTokenHeader = 'Lightdash-App-Preview-Token';



export const LightdashCustomSqlProvenanceChartUuidHeader =
    'Lightdash-Custom-Sql-Provenance-Chart-Uuid';
export const LIGHTDASH_APP_PREVIEW_TOKEN_MAX_AGE_SECONDS = 60 * 60;







export const LightdashSignedDownloadHeader = 'Lightdash-Signed-Download';

export const getRequestMethod = (
    headerValue: string | undefined,
): RequestMethod =>
    isRequestMethod(headerValue) ? headerValue : RequestMethod.UNKNOWN;
