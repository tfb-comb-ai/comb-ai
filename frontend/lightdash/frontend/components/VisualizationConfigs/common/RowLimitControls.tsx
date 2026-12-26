// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import type { RowLimit } from '@lightdash/common';
import { Group, SegmentedControl, Switch, Text } from '@mantine/core';
import { type FC } from 'react';
import { NumberInput } from '../../common/NumberInput';

const MODE_OPTIONS = [
    { get label() { return shuziBiTranslate("lightdash:ui_show_923c763f"); }, value: 'show' },
    { get label() { return shuziBiTranslate("lightdash:native_filters_summary_hide"); }, value: 'hide' },
];

const DIRECTION_OPTIONS = [
    { get label() { return shuziBiTranslate("lightdash:ui_first_53b0c153"); }, value: 'first' },
    { get label() { return shuziBiTranslate("lightdash:ui_last_eae9069e"); }, value: 'last' },
];

type Props = {
    rowLimit: RowLimit | undefined;
    onRowLimitChange: (rowLimit: RowLimit | undefined) => void;
};

export const RowLimitControls: FC<Props> = ({ rowLimit, onRowLimitChange }) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <>
        <Switch
            size="xs"
            label={shuziBiTranslate("lightdash:ui_limit_displayed_rows_fbad149f")}
            checked={rowLimit !== undefined}
            onChange={(e) =>
                onRowLimitChange(
                    e.currentTarget.checked
                        ? { mode: 'show', direction: 'first', count: 50 }
                        : undefined,
                )
            }
        />
        {rowLimit !== undefined && (
            <Group gap="xs" wrap="nowrap">
                <SegmentedControl
                    size="xs"
                    data={MODE_OPTIONS}
                    value={rowLimit.mode}
                    onChange={(value) =>
                        onRowLimitChange({
                            ...rowLimit,
                            mode: value as 'show' | 'hide',
                        })
                    }
                />
                <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_the_3c456de6" /> </Text>
                <SegmentedControl
                    size="xs"
                    data={DIRECTION_OPTIONS}
                    value={rowLimit.direction}
                    onChange={(value) =>
                        onRowLimitChange({
                            ...rowLimit,
                            direction: value as 'first' | 'last',
                        })
                    }
                />
                <NumberInput
                    size="xs"
                    w={60}
                    min={1}
                    allowDecimal={false}
                    value={rowLimit.count}
                    onChange={(value) =>
                        onRowLimitChange({
                            ...rowLimit,
                            count: typeof value === 'number' ? value : 50,
                        })
                    }
                />
                <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_rows_0a8bf4a1" /> </Text>
            </Group>
        )}
    </>
); };
