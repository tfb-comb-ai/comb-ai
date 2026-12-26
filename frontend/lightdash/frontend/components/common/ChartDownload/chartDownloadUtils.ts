// @ts-nocheck
import { ChartType } from '@lightdash/common';
import JsPDF from 'jspdf';
import { saveExport } from '@/lightdash/adapter/export/downloads'; // SHUZI-PATCH

const FILE_NAME = 'lightdash_chart';
export const CHART_TYPES_WITHOUT_IMAGE_EXPORT = [
    ChartType.CUSTOM,
    ChartType.BIG_NUMBER,
    ChartType.TABLE,
    ChartType.MAP,

    ChartType.DATA_APP_VIZ,
];

export const CHART_TYPES_WITHOUT_DATA_EXPORT: ChartType[] = Object.values(
    ChartType,
).filter((type) => type !== ChartType.TABLE);




export const isSavedDataAppVizDashboardImageExportAvailable = ({
    chartType,
    canExportData,
    hasDashboardFilters,
    hasParameterOverrides,
    hasUnpublishedChanges,
    hasDateZoom,
    hasDashboardColorPalette,
    isEmbedded,
    isMinimal,
}: {
    chartType: ChartType;
    canExportData: boolean;
    hasDashboardFilters: boolean;
    hasParameterOverrides: boolean;
    hasUnpublishedChanges: boolean;
    hasDateZoom: boolean;
    hasDashboardColorPalette: boolean;
    isEmbedded: boolean;
    isMinimal: boolean;
}) =>
    chartType === ChartType.DATA_APP_VIZ &&
    canExportData &&
    !hasDashboardFilters &&
    !hasParameterOverrides &&
    !hasUnpublishedChanges &&
    !hasDateZoom &&
    !hasDashboardColorPalette &&
    !isEmbedded &&
    !isMinimal;

export enum DownloadType {
    JPEG = 'JPEG',
    PNG = 'PNG',
    SVG = 'SVG',
    PDF = 'PDF',
    JSON = 'JSON',
}

export const base64SvgToBase64Image = async (
    originalBase64: string,
    width: number,
    type: 'jpeg' | 'png' = 'png',
    isBackgroundTransparent: boolean = false,
): Promise<string> => {
    return new Promise((resolve, reject) => {
        const img = document.createElement('img');
        img.onerror = () => {
            reject(new Error('Unable to load chart SVG for rasterization'));
        };
        img.onload = () => {
            document.body.appendChild(img);
            const ratio = img.clientWidth / img.clientHeight || 1;
            document.body.removeChild(img);
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = width / ratio;
            const ctx = canvas.getContext('2d');
            if (ctx) {
                if (
                    type === 'jpeg' ||
                    (type === 'png' && !isBackgroundTransparent)
                ) {
                    ctx.fillStyle = 'white';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                }
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                try {
                    const data = canvas.toDataURL(`image/${type}`);
                    resolve(data);
                } catch (e: any) {
                    reject(e);
                }
            } else {
                reject(new Error('Could not get canvas context'));
            }
        };
        img.src = originalBase64;
    });
};

export function downloadImage(base64: string, name?: string) {
    void saveExport(base64, name || FILE_NAME); // SHUZI-PATCH
}




export async function downloadImageUrl(url: string, name?: string) {
    await saveExport(url, name || FILE_NAME); // SHUZI-PATCH
}

export function downloadJson(object: Object) {
    const data = JSON.stringify(object);
    const blob = new Blob([data], { type: 'application/json' });
    void saveExport(blob, `${FILE_NAME}.json`); // SHUZI-PATCH
}

export function downloadPdf(
    base64: string,
    width: number,
    height: number,
    name?: string,
) {
    const padding: number = 20;
    let doc: JsPDF;
    if (width > height) {
        doc = new JsPDF('l', 'mm', [width + padding * 2, height + padding * 2]);
    } else {
        doc = new JsPDF('p', 'mm', [height + padding * 2, width + padding * 2]);
    }
    doc.addImage({
        imageData: base64,
        x: padding,
        y: padding,
        width,
        height,
    });
    void saveExport(doc.output('blob'), name || FILE_NAME); // SHUZI-PATCH
}
