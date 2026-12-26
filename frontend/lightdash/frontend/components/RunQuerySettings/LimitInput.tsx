// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type NumberInputProps } from '@mantine/core';
import { NumberInput } from '../common/NumberInput';
import { type Props } from './index';

type LimitInputProps = Pick<
    Props,
    'limit' | 'maxLimit' | 'onLimitChange' | 'size'
> & {
    numberInputProps?: Omit<NumberInputProps, 'value' | 'onChange'>;
};

const LimitInput = ({
    limit,
    maxLimit,
    onLimitChange,
    size,
    numberInputProps,
}: LimitInputProps) => {
const shuziBiLocale = shuziBiUseLocale();

    if (!maxLimit) return null;

    return (
        <NumberInput
            value={limit}
            onChange={(value) => {
                if (typeof value === 'number') {
                    onLimitChange(value);
                }
            }}
            min={1}
            max={maxLimit}
            step={100}
            size={size}
            label={shuziBiTranslate("lightdash:ui_row_limit_24b13ba7")}
            clampBehavior="strict"
            {...numberInputProps}
        />
    );
};

export default LimitInput;
