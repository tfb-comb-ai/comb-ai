// @ts-nocheck
import { type FC } from 'react';

type Props = {
    title?: string;
};

const APP_NAME = 'Lightdash';
const PREFIX = (process.env.NODE_ENV !== "production") ? '(DEV) ' : '';

export const DocumentTitle: FC<Props> = ({ title }) => {
    const fullTitle = title
        ? `${PREFIX}${title} - ${APP_NAME}`
        : `${PREFIX}${APP_NAME}`;
    return <title>{fullTitle}</title>;
};
