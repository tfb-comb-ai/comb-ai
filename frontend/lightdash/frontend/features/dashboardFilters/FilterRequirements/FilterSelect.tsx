// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Select, Stack, Text } from '@mantine/core';
import { type FC } from 'react';
import classes from './FilterRequirements.module.css';

export type SelectableFilter = {
    value: string;
    label: string;
    disabled: boolean;
    reason: string | null;
};

type FilterSelectProps = {
    selectableFilters: SelectableFilter[];
    placeholder: string;
    onSelect: (filterId: string) => void;
};





const FilterSelect: FC<FilterSelectProps> = ({
    selectableFilters,
    placeholder,
    onSelect,
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Select
        size="xs"
        w={150}
        aria-label={shuziBiTranslate("lightdash:ui_add_filter_to_rule_9e73c110")}
        placeholder={placeholder}
        value={null}
        data={selectableFilters}
        comboboxProps={{ withinPortal: false }}
        classNames={{ input: classes.addFilterInput }}
        onChange={(filterId) => {
            if (filterId) onSelect(filterId);
        }}
        renderOption={({ option }) => {
            const reason = selectableFilters.find(
                (filter) => filter.value === option.value,
            )?.reason;
            return (
                <Stack gap={0}>
                    <Text size="xs">{option.label}</Text>
                    {reason && (
                        <Text size="xs" c="dimmed">
                            {reason}
                        </Text>
                    )}
                </Stack>
            );
        }}
    />
); };

export default FilterSelect;
