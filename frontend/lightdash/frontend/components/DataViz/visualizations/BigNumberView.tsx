// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type AnyType, type BigNumberSpec } from '@lightdash/common';
import { Box, LoadingOverlay } from '@mantine/core';
import { type SerializedError } from '@reduxjs/toolkit';
import { IconAlertCircle } from '@tabler/icons-react';
import { memo, type FC } from 'react';
import { BigNumberDisplay } from '../../common/BigNumber/BigNumberDisplay';
import SuboptimalState from '../../common/SuboptimalState/SuboptimalState';

type Props = {




    spec: Record<string, AnyType> | undefined;
    isLoading: boolean;
    error?: SerializedError | null;
    hasValueField: boolean;
};

const BigNumberView: FC<Props> = memo(
    ({ spec: rawSpec, isLoading, error, hasValueField }) => {
const shuziBiLocale = shuziBiUseLocale();

        const spec = rawSpec as BigNumberSpec | undefined;

        if (!hasValueField) {
            return (
                <SuboptimalState
                    title={shuziBiTranslate("lightdash:ui_incomplete_chart_configuration_97e0cf35")}
                    description={shuziBiTranslate("lightdash:ui_you_re_missing_a_value_field_c931f569")}
                    icon={IconAlertCircle}
                    mt="xl"
                />
            );
        }

        if (error && !isLoading) {
            return (
                <SuboptimalState
                    title={shuziBiTranslate("lightdash:ui_error_generating_chart_329d933b")}
                    description={error.message}
                    icon={IconAlertCircle}
                    mt="xl"
                />
            );
        }

        return (
            <Box
                h="100%"
                w="100%"
                pos="relative"
                data-testid="chart-view-big_number"
                className="sentry-block ph-no-capture"
            >
                <LoadingOverlay
                    visible={isLoading}
                    loaderProps={{ color: 'gray' }}
                />

                {spec && (
                    <BigNumberDisplay
                        value={spec.formattedValue}
                        label={spec.label}
                        showLabel={spec.showLabel}
                        flipColors={spec.flipColors}
                        valueColor={spec.valueColor}
                        comparison={spec.comparison}
                    />
                )}
            </Box>
        );
    },
);

export default BigNumberView;
