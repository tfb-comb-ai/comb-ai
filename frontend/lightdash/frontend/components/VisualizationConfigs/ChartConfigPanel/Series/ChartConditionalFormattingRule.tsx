// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    FilterOperator,
    FilterType,
    isNumericItem,
    isStringDimension,
    type ConditionalFormattingWithFilterOperator,
    type FilterableItem,
} from '@lightdash/common';
import {
    TextInput,
    Collapse,
    Group,
    Stack,
    Text,
    ActionIcon,
    Select,
    Tooltip,
} from '@mantine/core';
import { useHover } from '@mantine/hooks';
import { IconChevronDown, IconChevronUp, IconTrash } from '@tabler/icons-react';
import { useMemo, useState, type FC } from 'react';
import { useProjectUuid } from '../../../../hooks/useProjectUuid';
import FilterInputComponent from '../../../common/Filters/FilterInputs';
import { getFilterOperatorOptions } from '../../../common/Filters/FilterInputs/utils';
import FiltersProvider from '../../../common/Filters/FiltersProvider';
import MantineIcon from '../../../common/MantineIcon';

type Props = {
    field: FilterableItem | undefined;
    rule: ConditionalFormattingWithFilterOperator;
    ruleIndex: number;
    hasRemove?: boolean;
    onChangeRule: (newRule: ConditionalFormattingWithFilterOperator) => void;
    onChangeRuleOperator: (operator: FilterOperator) => void;
    onRemoveRule: () => void;
};

export const ChartConditionalFormattingRule: FC<Props> = ({
    field,
    rule,
    ruleIndex,
    hasRemove,
    onChangeRule,
    onChangeRuleOperator,
    onRemoveRule,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const { ref, hovered } = useHover();
    const [isOpen, setIsOpen] = useState(ruleIndex === 0);

    const filterType: FilterType.NUMBER | FilterType.STRING | undefined =
        useMemo(() => {
            if (isNumericItem(field)) return FilterType.NUMBER;
            if (isStringDimension(field)) return FilterType.STRING;
            return undefined;
        }, [field]);

    const filterOperatorOptions = useMemo(() => {
        if (!filterType) return [];
        if (filterType === FilterType.NUMBER) {
            return getFilterOperatorOptions(filterType);
        }
        return [
            { value: FilterOperator.EQUALS, label: shuziBiTranslate("lightdash:ui_equals_3f550697") },
            { value: FilterOperator.NOT_EQUALS, label: shuziBiTranslate("lightdash:ui_does_not_equal_5229d9b9") },
            { value: FilterOperator.INCLUDE, label: shuziBiTranslate("lightdash:ui_contains_778c0828") },
        ];
    }, [filterType, shuziBiLocale]);

    return (
        <Stack gap="xs" ref={ref}>
            <Group wrap="nowrap" justify="space-between">
                <Group gap="xs">
                    <Text fw={500} fz="xs"> <ShuziBiText i18nKey="lightdash:ui_condition_3f270ae0" /> {ruleIndex + 1}
                    </Text>
                    {hasRemove && hovered && (
                        <Tooltip label={shuziBiTranslate("lightdash:ui_remove_condition_3e292c70")} position="left">
                            <ActionIcon onClick={onRemoveRule}>
                                <MantineIcon icon={IconTrash} />
                            </ActionIcon>
                        </Tooltip>
                    )}
                </Group>
                <ActionIcon onClick={() => setIsOpen(!isOpen)} size="sm">
                    <MantineIcon
                        icon={isOpen ? IconChevronUp : IconChevronDown}
                    />
                </ActionIcon>
            </Group>
            <Collapse expanded={isOpen}>
                <Group wrap="nowrap" gap="xs">
                    <Select
                        allowDeselect={false}
                        value={rule.operator}
                        data={filterOperatorOptions}
                        onChange={(value) => {
                            if (!value) return;
                            onChangeRuleOperator(value as FilterOperator);
                        }}
                        placeholder={shuziBiTranslate("lightdash:ui_condition_3f270ae0")}
                        disabled={!field || !filterType}
                    />
                    <Select
                        allowDeselect={false}
                        display={field && filterType ? 'none' : 'block'}
                        placeholder={shuziBiTranslate("lightdash:ui_value_s_e9a860d7")}
                        data={[]}
                        disabled={!field || !filterType}
                    />
                    {projectUuid && filterType ? (
                        <FiltersProvider projectUuid={projectUuid}>
                            {field ? (
                                <FilterInputComponent
                                    filterType={filterType}
                                    field={field}
                                    rule={rule}
                                    onChange={onChangeRule}
                                />
                            ) : (
                                <TextInput
                                    size="xs"
                                    disabled
                                    placeholder={shuziBiTranslate("lightdash:ui_values_3d0b49d0")}
                                />
                            )}
                        </FiltersProvider>
                    ) : null}
                </Group>
            </Collapse>
        </Stack>
    );
};
