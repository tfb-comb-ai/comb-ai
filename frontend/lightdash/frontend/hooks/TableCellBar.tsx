// @ts-nocheck
import { Box, Text } from '@mantine/core';
import { type ReactNode } from 'react';

type TableCellBarProps = {
    value: number;
    formatted: string;


    maxLabel: string;
    min: number;
    max: number;
    color?: string;
    negativeColor?: string;
};

const BAR_HEIGHT = '20px';
const MIN_BAR_WIDTH = '2px';
const DEFAULT_BAR_COLOR = '#5470c6';

const clamp = (n: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, n));

export const TableCellBar = ({
    value,
    formatted,
    maxLabel,
    min,
    max,
    color = DEFAULT_BAR_COLOR,
    negativeColor,
}: TableCellBarProps) => {


    const range = Math.max(max, 0) - min;
    const negativeBarColor = negativeColor ?? color;



    const isDiverging = min < 0 && range > 0;

    let bar: ReactNode;

    if (!isDiverging) {

        const percentage =
            range > 0 ? clamp(((value - min) / range) * 100, 0, 100) : 0;

        bar =
            value > 0 ? (
                <Box
                    h={BAR_HEIGHT}
                    w={`${percentage}%`}
                    bg={color}
                    maw="100%"

                    miw={MIN_BAR_WIDTH}
                    style={{ borderRadius: '2px' }}
                />
            ) : (
                <Box />
            );
    } else {





        const zeroPercent = clamp(((0 - min) / range) * 100, 0, 100);
        const positiveWidth =
            value > 0 ? clamp((value / range) * 100, 0, 100 - zeroPercent) : 0;
        const negativeWidth =
            value < 0 ? clamp((-value / range) * 100, 0, zeroPercent) : 0;
        const showZeroLine = zeroPercent > 0 && zeroPercent < 100;

        bar = (
            <Box
                h={BAR_HEIGHT}
                style={{
                    position: 'relative',
                    width: '100%',


                    overflow: 'hidden',
                }}
            >
                {showZeroLine && (
                    <Box
                        aria-hidden
                        style={{
                            position: 'absolute',
                            left: `${zeroPercent}%`,
                            top: 0,
                            bottom: 0,
                            width: '1px',
                            transform: 'translateX(-0.5px)',
                            backgroundColor: 'var(--mantine-color-ldGray-3)',
                        }}
                    />
                )}
                {value > 0 && (
                    <Box
                        h={BAR_HEIGHT}
                        bg={color}
                        miw={MIN_BAR_WIDTH}
                        style={{
                            position: 'absolute',
                            top: 0,

                            left: `${zeroPercent}%`,
                            width: `${positiveWidth}%`,
                            borderRadius: '0 2px 2px 0',
                        }}
                    />
                )}
                {value < 0 && (
                    <Box
                        h={BAR_HEIGHT}
                        bg={negativeBarColor}
                        miw={MIN_BAR_WIDTH}
                        style={{
                            position: 'absolute',
                            top: 0,

                            right: `${100 - zeroPercent}%`,
                            width: `${negativeWidth}%`,
                            borderRadius: '2px 0 0 2px',
                        }}
                    />
                )}
            </Box>
        );
    }

    return (
        <Box
            style={{
                display: 'grid',

                gridTemplateColumns: '1fr auto',
                alignItems: 'center',
                gap: '4px',
            }}
        >
            {bar}



            <Box display="grid">
                {maxLabel !== formatted && (
                    <Text
                        span
                        aria-hidden
                        fz="xs"
                        style={{
                            gridArea: '1 / 1',
                            visibility: 'hidden',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {maxLabel}
                    </Text>
                )}
                <Text
                    span
                    fz="xs"
                    style={{
                        gridArea: '1 / 1',
                        justifySelf: 'end',
                        whiteSpace: 'nowrap',
                    }}
                >
                    {formatted}
                </Text>
            </Box>
        </Box>
    );
};
