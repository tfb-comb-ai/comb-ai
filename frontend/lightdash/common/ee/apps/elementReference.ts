// @ts-nocheck





export type DataAppElementReference = {
    tag: string;
    text: string;
    loc: string;
};





export const elementReferenceToWireString = ({
    tag,
    text,
    loc,
}: DataAppElementReference): string => {
    const head = text ? `${tag} "${text}"` : tag;
    return loc ? `[${head} @${loc}]` : `[${head}]`;
};


export const dataAppElementContextKey = ({
    appUuid,
    version,
    tag,
    text,
    loc,
}: DataAppElementReference & { appUuid: string; version: number }): string =>
    `data_app_element:${appUuid}:${version}:${elementReferenceToWireString({ tag, text, loc })}`;


export const dataAppRestoreContextKey = ({
    appUuid,
    version,
}: {
    appUuid: string;
    version: number;
}): string => `data_app_restore:${appUuid}:${version}`;

export const dataAppContextKey = (appUuid: string): string =>
    `data_app:${appUuid}`;

export const designContextKey = (designUuid: string): string =>
    `design:${designUuid}`;
