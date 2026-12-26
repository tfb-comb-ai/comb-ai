// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type Dimension } from '@lightdash/common';
import { Tooltip } from '@mantine/core';
import { IconPhotoOff } from '@tabler/icons-react';
import { useState } from 'react';
import MantineIcon from '../MantineIcon';

export const BrokenImageCell = ({
    imageUrl,
    error,
}: {
    imageUrl: string;
    error?: string;
}) => {
const shuziBiLocale = shuziBiUseLocale();

    return (
        <Tooltip
            w="400px"
            label={shuziBiTranslate("lightdash:template_d4f383b1f8a1", {v0: String(imageUrl), v1: String((error ? `: ${error}` : ''))})}
        >
            <span style={{ display: 'inline-block', lineHeight: 0 }}>
                <MantineIcon icon={IconPhotoOff} size="xxl" color="gray" />{' '}

            </span>
        </Tooltip>
    );
};

export const ImageCell = ({
    item,
    imageUrl,
}: {
    item: Dimension;
    imageUrl: string;
}) => {
    const [isBroken, setIsBroken] = useState(false);

    if (isBroken) {
        return <BrokenImageCell imageUrl={imageUrl} />;
    }


    const width = item.image?.width;
    const height = item.image?.height;

    const size =
        width || height
            ? {
                  width: width ? `${width}px` : 'auto',
                  height: height ? `${height}px` : 'auto',
              }
            : { height: '32px', width: 'auto' };



    const objectFit = (item.image?.fit ??
        'cover') as React.CSSProperties['objectFit'];

    const imageStyle: React.CSSProperties = {
        display: 'block',
        objectFit,
        ...size,
    };

    return (
        <Tooltip
            label={

                <img
                    src={imageUrl}
                    alt=""
                    style={{ maxWidth: '400px', maxHeight: '400px' }}
                />
            }
        >

            <img
                src={imageUrl}
                alt=""
                style={imageStyle}
                onError={() => setIsBroken(true)}
            />
        </Tooltip>
    );
};
