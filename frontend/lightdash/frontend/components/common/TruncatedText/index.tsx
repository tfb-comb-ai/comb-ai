// @ts-nocheck
import { getDefaultZIndex, Text, Tooltip, type TextProps } from '@mantine/core';
import { type FC } from 'react';
import { useIsTruncated } from '../../../hooks/useIsTruncated';

interface TruncatedTextProps extends Omit<TextProps, 'truncate'> {
    children: string;
    maxWidth: number | string;



    inline?: boolean;


    tooltipMaxLength?: number;
}

const TOOLTIP_MAX_WIDTH = 400;





const TruncatedText: FC<TruncatedTextProps> = ({
    children,
    maxWidth,
    inline,
    tooltipMaxLength,
    ...textProps
}) => {
    const { ref, isTruncated } = useIsTruncated<HTMLParagraphElement>();
    const isCapped = tooltipMaxLength !== undefined;
    const label =
        isCapped && children.length > tooltipMaxLength
            ? `${children.slice(0, tooltipMaxLength).trimEnd()}…`
            : children;

    return (
        <Tooltip
            label={label}
            disabled={!isTruncated}
            multiline={isCapped}
            maw={isCapped ? TOOLTIP_MAX_WIDTH : undefined}
            zIndex={getDefaultZIndex('max')}
        >
            <Text
                ref={ref}
                fz="sm"
                truncate="end"
                maw={maxWidth}
                span={inline}
                {...textProps}
            >
                {children}
            </Text>
        </Tooltip>
    );
};

export default TruncatedText;
