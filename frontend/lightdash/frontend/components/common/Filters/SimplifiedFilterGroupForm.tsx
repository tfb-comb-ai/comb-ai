// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type FilterableField, type FilterRule } from '@lightdash/common';
import { Stack, Text, Tooltip } from '@mantine/core';
import { memo, useCallback, type FC } from 'react';
import FilterRuleForm from './FilterRuleForm';

type Props = {
    fields: FilterableField[];
    filterRules: FilterRule[];
    isEditMode: boolean;
    onChange: (value: FilterRule[]) => void;
};

const SimplifiedFilterGroupForm: FC<Props> = memo(
    ({ isEditMode, fields, filterRules, onChange }) => {
const shuziBiLocale = shuziBiUseLocale();

        const onDeleteItem = useCallback(
            (index: number) => {
                onChange([
                    ...filterRules.slice(0, index),
                    ...filterRules.slice(index + 1),
                ]);
            },
            [filterRules, onChange],
        );

        const onChangeItem = useCallback(
            (index: number, item: FilterRule) => {
                onChange([
                    ...filterRules.slice(0, index),
                    item,
                    ...filterRules.slice(index + 1),
                ]);
            },
            [filterRules, onChange],
        );

        return (
            <Stack flex={1}>
                <Tooltip
                    label={shuziBiTranslate("lightdash:ui_you_can_only_use_the_and_operator_when_combining_metrics_dimensions_bf06f477")}
                    disabled={filterRules.length > 1}
                    arrowPosition="center"
                >
                    <Text c="dimmed" fz="xs"> <ShuziBiText i18nKey="lightdash:ui_all_of_the_following_conditions_match_33765b5f" /> </Text>
                </Tooltip>

                <Stack gap="sm">
                    {filterRules.map((item, index) => (
                        <FilterRuleForm
                            isEditMode={isEditMode}
                            key={item.id}
                            filterRule={item}
                            fields={fields}
                            onChange={(value) => onChangeItem(index, value)}
                            onDelete={() => onDeleteItem(index)}
                        />
                    ))}
                </Stack>
            </Stack>
        );
    },
);

SimplifiedFilterGroupForm.displayName = 'SimplifiedFilterGroupForm';

export default SimplifiedFilterGroupForm;
