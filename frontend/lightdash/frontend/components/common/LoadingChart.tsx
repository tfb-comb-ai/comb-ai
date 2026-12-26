// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { LOADING_CHART_CLASS } from '@lightdash/common';
import { Box } from '@mantine/core';
import { clsx } from 'clsx';
import { type FC } from 'react';
import EmptyStateLoader from './EmptyStateLoader';

type LoadingChartProps = {
    className?: string;
};








const LoadingChart: FC<LoadingChartProps> = ({ className }) => {
const shuziBiLocale = shuziBiUseLocale();

    return (
        <Box
            h="100%"
            w="100%"
            py="50px"
            className={clsx(LOADING_CHART_CLASS, className)}
        >
            <EmptyStateLoader title={shuziBiTranslate("lightdash:ui_loading_chart_64bb5f45")} />
        </Box>
    );
};

export default LoadingChart;
