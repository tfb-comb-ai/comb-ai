// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    addFilterRule,
    deleteFilterRuleFromGroup,
    getFiltersFromGroup,
    getFilterTypeFromItem,
    getItemId,
    getItemLabelWithoutTableName,
    getTotalFilterRules,
    hasNestedGroups,
    isAndFilterGroup,
    isFilterableField,
    isOrFilterGroup,
    type FilterGroup,
    type FilterRule,
    type Filters,
    type OrFilterGroup,
} from '@lightdash/common';
import {
    ActionIcon,
    Box,
    Button,
    Code,
    Divider,
    Group,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import { IconAlertTriangle, IconPlus, IconX } from '@tabler/icons-react';
import { memo, useCallback, useMemo, useRef, type FC } from 'react';
import { useToggle } from 'react-use';
import { v4 as uuidv4 } from 'uuid';
import {
    type FieldsWithSuggestions,
    type FieldWithSuggestions,
} from '../../Explorer/FiltersCard/useFieldsWithSuggestions';
import FieldSelect from '../FieldSelect';
import MantineIcon from '../MantineIcon';
import { FILTER_SELECT_LIMIT } from './constants';
import FilterGroupForm from './FilterGroupForm';
import { getFilterOperatorOptions } from './FilterInputs/utils';
import SimplifiedFilterGroupForm from './SimplifiedFilterGroupForm';
import useFiltersContext from './useFiltersContext';

type Props = {
    filters: Filters;
    setFilters: (value: Filters) => void;
    isEditMode: boolean;
};

type InvalidFilterRule =
    | { reason: 'unknown_field'; rule: FilterRule }
    | {
          reason: 'invalid_operator';
          rule: FilterRule;
          fieldLabel: string;
      };

const getInvalidFilterRules = (
    fields: FieldWithSuggestions[],
    filterRules: FilterRule[],
): InvalidFilterRule[] =>
    filterRules.reduce<InvalidFilterRule[]>((accumulator, filterRule) => {
        const fieldInRule = fields.find(
            (field) => getItemId(field) === filterRule.target.fieldId,
        );

        if (!fieldInRule) {
            return [
                ...accumulator,
                { reason: 'unknown_field', rule: filterRule },
            ];
        }

        if (!isFilterableField(fieldInRule)) {
            return accumulator;
        }

        const filterType = getFilterTypeFromItem(fieldInRule);
        const validOperators = getFilterOperatorOptions(
            filterType,
            fieldInRule,
        ).map((option) => option.value);

        if (!validOperators.includes(filterRule.operator)) {
            return [
                ...accumulator,
                {
                    reason: 'invalid_operator',
                    rule: filterRule,
                    fieldLabel: getItemLabelWithoutTableName(fieldInRule),
                },
            ];
        }

        return accumulator;
    }, []);

type AddFilterSectionProps = {
    isOpen: boolean;
    fields: FieldWithSuggestions[];
    totalFilterRules: number;
    baseTable?: string;
    toggleFieldInput: () => void;
    clearAllFilters: () => void;
    addFieldRule: (field: FieldWithSuggestions) => void;
};

const AddFilterSection: FC<AddFilterSectionProps> = ({
    isOpen,
    fields,
    totalFilterRules,
    baseTable,
    toggleFieldInput,
    clearAllFilters,
    addFieldRule,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    return (
        <Box
            pos="relative"
            style={{
                zIndex: 2,
                backgroundColor: 'var(--mantine-color-body)',
            }}
        >
            {!isOpen ? (
                <Group align="center" justify="space-between" flex={1}>
                    <Button
                        variant="light"
                        size="xs"
                        leftSection={<MantineIcon icon={IconPlus} />}
                        disabled={fields.length <= 0}
                        onClick={toggleFieldInput}
                        data-testid="FiltersForm/add-filter-button"
                    > <ShuziBiText i18nKey="lightdash:native_filters_addFilter" /> </Button>
                    {totalFilterRules > 0 && (
                        <Tooltip label={shuziBiTranslate("lightdash:ui_clear_all_filters_07191391")} position="bottom">
                            <Button
                                variant="light"
                                size="xs"
                                color="gray"
                                onClick={clearAllFilters}
                                disabled={totalFilterRules === 0}
                            > <ShuziBiText i18nKey="lightdash:native_filters_actions_clearAll" /> </Button>
                        </Tooltip>
                    )}
                </Group>
            ) : (
                <FieldSelect
                    limit={FILTER_SELECT_LIMIT}
                    size="xs"
                    maw={300}
                    hasGrouping
                    baseTable={baseTable}
                    items={fields}
                    onChange={(field) => {
                        if (!field) return;
                        addFieldRule(field);
                    }}
                    onClosed={toggleFieldInput}
                    rightSection={
                        <ActionIcon onClick={toggleFieldInput}>
                            <MantineIcon icon={IconX} />
                        </ActionIcon>
                    }
                />
            )}
        </Box>
    );
};

const FiltersForm: FC<Props> = memo(({ filters, setFilters, isEditMode }) => {

    const { itemsMap, baseTable } = useFiltersContext<FieldsWithSuggestions>();
    const [isOpen, toggleFieldInput] = useToggle(false);
    const fields = useMemo<FieldWithSuggestions[]>(() => {
        return Object.values(itemsMap);
    }, [itemsMap]);

    const totalFilterRules = getTotalFilterRules(filters);
    const clearAllFilters = useCallback(() => {
        setFilters({});
    }, [setFilters]);
    const invalidFilterRules = getInvalidFilterRules(fields, totalFilterRules);
    const hasInvalidFilterRules = invalidFilterRules.length > 0;

    const showSimplifiedForm: boolean =
        totalFilterRules.length < 2 && !hasNestedGroups(filters);

    const addFieldRule = useCallback(
        (field: FieldWithSuggestions) => {
            if (isFilterableField(field)) {
                setFilters(addFilterRule({ filters, field }));
                toggleFieldInput(false);
            }
        },
        [filters, setFilters, toggleFieldInput],
    );

    const updateFiltersFromGroup = useCallback(
        (filterGroup: FilterGroup) => {
            setFilters(getFiltersFromGroup(filterGroup, fields));
        },
        [fields, setFilters],
    );

    const andRootFilterGroupItems = useMemo(() => {
        const dimensionAndGroupItems =
            filters.dimensions && isAndFilterGroup(filters.dimensions)
                ? filters.dimensions.and
                : [];
        const metricAndGroupItems =
            filters.metrics && isAndFilterGroup(filters.metrics)
                ? filters.metrics.and
                : [];
        const tableCalculationAndGroupItems =
            filters.tableCalculations &&
            isAndFilterGroup(filters.tableCalculations)
                ? filters.tableCalculations.and
                : [];

        return [
            ...dimensionAndGroupItems,
            ...metricAndGroupItems,
            ...tableCalculationAndGroupItems,
        ];
    }, [filters.dimensions, filters.metrics, filters.tableCalculations]);

    const orRootFilterGroups = useMemo(() => {
        const groups: OrFilterGroup[] = [];

        if (filters.dimensions && isOrFilterGroup(filters.dimensions)) {
            groups.push(filters.dimensions);
        }

        if (filters.metrics && isOrFilterGroup(filters.metrics)) {
            groups.push(filters.metrics);
        }

        if (
            filters.tableCalculations &&
            isOrFilterGroup(filters.tableCalculations)
        ) {
            groups.push(filters.tableCalculations);
        }

        return groups;
    }, [filters.dimensions, filters.metrics, filters.tableCalculations]);



    const rootFilterGroupId = useRef(uuidv4());

    const rootFilterGroup: FilterGroup = useMemo(() => {

        if (orRootFilterGroups.length === 0) {
            return {
                id: rootFilterGroupId.current,
                and: andRootFilterGroupItems,
            };
        }


        if (andRootFilterGroupItems.length === 0) {

            return orRootFilterGroups.length === 1
                ? orRootFilterGroups[0]
                : {
                      id: rootFilterGroupId.current,
                      and: orRootFilterGroups,
                  };
        }


        return {
            id: rootFilterGroupId.current,
            and: [...andRootFilterGroupItems, ...orRootFilterGroups],
        };
    }, [andRootFilterGroupItems, orRootFilterGroups]);

    return (
        <Stack gap="xs" pos="relative" m="sm" flex={1}>
            {totalFilterRules.length >= 1 &&
                (showSimplifiedForm ? (
                    <SimplifiedFilterGroupForm
                        fields={fields}
                        isEditMode={isEditMode}
                        filterRules={getTotalFilterRules(filters)}
                        onChange={(filterRules) => {

                            updateFiltersFromGroup({
                                id: uuidv4(),
                                and: filterRules,
                            });
                        }}
                    />
                ) : (
                    <>
                        <Divider
                            orientation="vertical"
                            pos="absolute"
                            h="100%"
                            top={0}
                            left={18}
                            style={{ zIndex: 1 }}
                        />

                        {rootFilterGroup && (
                            <FilterGroupForm
                                hideLine
                                hideButtons
                                filterGroup={rootFilterGroup}
                                fields={fields}
                                isEditMode={isEditMode}
                                onChange={updateFiltersFromGroup}
                                onDelete={() => setFilters({})}
                            />
                        )}
                    </>
                ))}

            {hasInvalidFilterRules && (
                <Stack gap="xs" pl={showSimplifiedForm ? undefined : 36}>
                    {invalidFilterRules.map((entry) => (
                        <Group
                            key={entry.rule.id}
                            gap="xs"
                            px="xs"
                            h={30}
                            wrap="nowrap"
                            style={{
                                border: '1px solid var(--mantine-color-yellow-6)',
                                borderRadius: 'var(--mantine-radius-sm)',
                            }}
                        >
                            <MantineIcon
                                icon={IconAlertTriangle}
                                color="yellow.6"
                            />
                            <Text c="yellow.6" fz="xs" flex={1}>
                                {entry.reason === 'unknown_field' ? (
                                    <> <ShuziBiText i18nKey="lightdash:ui_tried_to_reference_field_with_unknown_id_89392b36" />{' '}
                                        <Code fw={500} fz="xs">
                                            {entry.rule.target.fieldId}
                                        </Code>
                                    </>
                                ) : (
                                    <> <ShuziBiText i18nKey="lightdash:ui_filter_on_b8465108" />{' '}
                                        <Code fw={500} fz="xs">
                                            {entry.fieldLabel}
                                        </Code>{' '} <ShuziBiText i18nKey="lightdash:ui_uses_an_invalid_operator_f2b90a30" />{' '}
                                        <Code fw={500} fz="xs">
                                            {entry.rule.operator}
                                        </Code>
                                    </>
                                )}
                            </Text>
                            <ActionIcon
                                size="sm"
                                onClick={() =>
                                    updateFiltersFromGroup(
                                        deleteFilterRuleFromGroup(
                                            rootFilterGroup,
                                            entry.rule.id,
                                        ),
                                    )
                                }
                            >
                                <MantineIcon icon={IconX} size="sm" />
                            </ActionIcon>
                        </Group>
                    ))}
                </Stack>
            )}

            {isEditMode && (
                <AddFilterSection
                    isOpen={isOpen}
                    fields={fields}
                    totalFilterRules={totalFilterRules.length}
                    baseTable={baseTable}
                    toggleFieldInput={toggleFieldInput}
                    clearAllFilters={clearAllFilters}
                    addFieldRule={addFieldRule}
                />
            )}
        </Stack>
    );
});

FiltersForm.displayName = 'FiltersForm';

export default FiltersForm;
