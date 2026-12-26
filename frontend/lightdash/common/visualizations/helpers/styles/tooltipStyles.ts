// @ts-nocheck
import {
    GRAY_0,
    GRAY_1,
    GRAY_3,
    GRAY_7,
    TOOLTIP_BACKGROUND,
} from './themeColors';





const stylesToString = (styles: Record<string, unknown>) =>
    Object.entries(styles)
        .map(([key, value]) => {

            const kebabKey = key.replace(/([A-Z])/g, '-$1').toLowerCase();
            return `${kebabKey}: ${value}`;
        })
        .join('; ');




export const getTooltipStyle = ({
    appendToBody = true,
}: {
    appendToBody?: boolean;
} = {}) => ({
    padding: 8,
    borderColor: GRAY_3,
    borderWidth: 1,
    borderRadius: 8,
    backgroundColor: TOOLTIP_BACKGROUND,
    renderMode: 'html' as const,
    confine: true,
    textStyle: {
        color: GRAY_7,
        fontSize: 12,
    },
    extraCssText:
        'box-shadow: 0px 8px 8px 0px rgba(0, 0, 0, 0.08), 0px 0px 1px 0px rgba(0, 0, 0, 0.25);',
    ...(appendToBody ? { appendToBody: true } : {}),
});




export const formatTooltipValue = (value: string): string => {
    const styles = stylesToString({
        display: 'inline-block',
        backgroundColor: GRAY_0,
        border: `1px solid ${GRAY_1}`,
        color: GRAY_7,
        padding: '2px 8px',
        borderRadius: '6px',
        fontWeight: 600,
        fontSize: '12px',
    });
    return `<span style="${styles}">${value}</span>`;
};




export const formatTooltipHeader = (header: string): string => {
    const styles = stylesToString({
        color: GRAY_7,
        fontWeight: 500,
        fontSize: '13px',
        paddingBottom: '8px',
    });
    return `<div style="${styles}">${header}</div>`;
};




export const getTooltipDivider = (): string => {
    const styles = stylesToString({
        height: '1px',
        backgroundColor: GRAY_1,
        marginBottom: '4px',
    });
    return `<div style="${styles}"></div>`;
};




export const formatColorIndicator = (color: string): string => {
    const styles = stylesToString({
        display: 'inline-block',
        width: '10px',
        height: '10px',
        backgroundColor: color,
        borderRadius: '2px',
        verticalAlign: 'middle',
    });
    return `<span style="${styles}"></span>`;
};





export const formatTooltipLabel = (text: string): string => {
    const styles = stylesToString({
        color: GRAY_7,
        fontSize: '11px',
    });
    return `<span style="${styles}">${text}</span>`;
};








export const formatTooltipRow = (
    colorIndicator: string,
    label: string,
    value: string,
): string => {
    const rowStyles = stylesToString({
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
    });
    const valueContainerStyles = stylesToString({
        marginTop: '2px',
        marginLeft: '16px',
    });
    return `<div style="${rowStyles}">${colorIndicator}${label}</div><div style="${valueContainerStyles}">${value}</div>`;
};








export const formatCartesianTooltipRow = (
    colorIndicator: string,
    seriesName: string,
    valuePill: string,
): string => {
    const rowStyles = stylesToString({
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginBottom: '2px',
    });
    const seriesNameStyles = stylesToString({
        color: GRAY_7,
        flex: '1',
        fontSize: '12px',
    });
    return `<div style="${rowStyles}">
        ${colorIndicator}
        <span style="${seriesNameStyles}">${seriesName}</span>
        ${valuePill}
    </div>`;
};
