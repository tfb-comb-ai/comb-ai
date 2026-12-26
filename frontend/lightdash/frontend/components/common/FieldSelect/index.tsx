// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getItemId,
    getItemLabel,
    getItemLabelWithoutTableName,
    isCustomDimension,
    isDimension,
    isField,
    isMetric,
    isTableCalculation,
    sortTimeFrames,
    type Item,
} from '@lightdash/common';
import {
    Box,
    CheckIcon,
    Group,
    Loader,
    Select,
    Text,
    Tooltip,
    type ComboboxItem,
    type ComboboxParsedItem,
    type OptionsFilter,
    type SelectProps,
} from '@mantine/core';
import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { FILTER_SELECT_LIMIT } from '../Filters/constants';
import FieldIcon from '../Filters/FieldIcon';
import classes from './FieldSelect.module.css';

interface FieldSelectItem extends ComboboxItem {
    item: Item;
    description?: string;
    size?: SelectProps['size'];


    tablePrefix?: string;
}

const ADD_TO_QUERY_GROUP_LABEL = 'Add to query';
const SUGGESTED_GROUP_LABEL = 'Suggested';




const optionsFilter: OptionsFilter = ({ options, search, limit }) => {
    const words = search.toLowerCase().trim().split(/\s+/);
    const matches = (option: ComboboxItem) => {
        const { label, tablePrefix } = option as FieldSelectItem;
        const haystack = `${tablePrefix ?? ''} ${label}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
    };

    const result: ComboboxParsedItem[] = [];
    let count = 0;
    for (const item of options) {
        if (count >= limit) break;
        if ('group' in item) {
            const kept: ComboboxItem[] = [];
            for (const option of item.items) {
                if (count >= limit) break;
                if (matches(option)) {
                    kept.push(option);
                    count += 1;
                }
            }
            if (kept.length > 0) result.push({ ...item, items: kept });
        } else if (matches(item)) {
            result.push(item);
            count += 1;
        }
    }
    return result;
};

type FieldSelectProps<T extends Item = Item> = Omit<
    SelectProps,
    'value' | 'data' | 'onChange'
> & {
    item?: T;
    items: T[];


    addItems?: T[];


    suggestedItems?: T[];


    loading?: boolean;
    inactiveItemIds?: string[];
    onChange: (value: T | undefined) => void;
    onClosed?: () => void;
    hasGrouping?: boolean;
    baseTable?: string;
    focusOnRender?: boolean;
};

const getLabel = (item: Item, hasGrouping: boolean) => {
    return hasGrouping
        ? getItemLabelWithoutTableName(item)
        : getItemLabel(item);
};

const FieldSelectComponent = <T extends Item = Item>({
    item,
    items,
    addItems,
    suggestedItems,
    loading = false,
    onChange,
    onClosed,
    inactiveItemIds = [],
    hasGrouping = false,
    baseTable,
    focusOnRender = false,
    ...rest
}: FieldSelectProps<T>) => {
const shuziBiLocale = shuziBiUseLocale();

    const inputRef = useRef<HTMLInputElement | null>(null);
    useEffect(() => {
        if (focusOnRender) {

            setTimeout(() => {
                if (inputRef.current) {
                    inputRef.current.focus();
                }
            }, 1);
        }
    }, [focusOnRender]);

    const [tableLabelMap, sortedItems, sortedAddItems] = useMemo(() => {
        const map = new Map<string, string>();

        const getTypePriority = (i: Item): number => {
            if (isDimension(i) || isCustomDimension(i)) return 1;
            if (isMetric(i)) return 2;
            return 3;
        };

        const getGroupKey = (i: Item): string => {
            if (
                isDimension(i) &&
                'timeIntervalBaseDimensionName' in i &&
                i.timeIntervalBaseDimensionName
            ) {
                return i.timeIntervalBaseDimensionName;
            }


            return i.name;
        };










        const compare = (a: T, b: T): number => {

            if (baseTable) {
                const aIsInTable = 'table' in a && a.table === baseTable;
                const bIsInTable = 'table' in b && b.table === baseTable;
                if (aIsInTable !== bIsInTable) return aIsInTable ? -1 : 1;
            }


            if (isField(a) && isField(b) && a.table !== b.table) {
                return (a.tableLabel || '').localeCompare(b.tableLabel || '');
            }


            const priorityDiff = getTypePriority(a) - getTypePriority(b);
            if (priorityDiff !== 0) return priorityDiff;


            const groupComparison = getGroupKey(a).localeCompare(
                getGroupKey(b),
            );
            if (groupComparison !== 0) return groupComparison;


            if (
                isDimension(a) &&
                isDimension(b) &&
                'timeInterval' in a &&
                'timeInterval' in b &&
                a.timeInterval &&
                b.timeInterval
            ) {
                return sortTimeFrames(a.timeInterval, b.timeInterval);
            }

            return getLabel(a, hasGrouping).localeCompare(
                getLabel(b, hasGrouping),
            );
        };

        const itemIds = new Set(items.map(getItemId));
        const dedupedAddItems = (addItems ?? []).filter(
            (i) => !itemIds.has(getItemId(i)),
        );
        const suggestedIds = new Set((suggestedItems ?? []).map(getItemId));
        const groupedItems = items.filter(
            (i) => !suggestedIds.has(getItemId(i)),
        );

        [...items, ...dedupedAddItems].forEach((i) => {
            if (
                isField(i) &&
                !isCustomDimension(i) &&
                i.table &&
                i.tableLabel
            ) {
                map.set(i.table, i.tableLabel);
            }
        });

        return [map, groupedItems.sort(compare), dedupedAddItems.sort(compare)];
    }, [items, addItems, suggestedItems, baseTable, hasGrouping]);

    const selectedItemId = useMemo(() => {
        return item ? getItemId(item) : null;
    }, [item]);

    const handleChange = useCallback(
        (value: string | null) => {
            const selectedField = value
                ? (items.find((f) => getItemId(f) === value) ??
                  sortedAddItems.find((f) => getItemId(f) === value))
                : undefined;
            onChange(selectedField);
        },
        [items, sortedAddItems, onChange],
    );

    const selectData = useMemo(() => {
        const itemEntries = sortedItems.map((i) => {
            const group =
                hasGrouping && isField(i)
                    ? i.tableLabel
                    : isCustomDimension(i)
                      ? tableLabelMap.get(i.table)
                      : isTableCalculation(i)
                        ? 'Table Calculations'
                        : undefined;
            const entry: FieldSelectItem = {
                item: i,
                value: getItemId(i),
                label: getLabel(i, hasGrouping),
                description: isField(i) ? i.description : undefined,
                disabled: inactiveItemIds.includes(getItemId(i)),
            };
            return { group, entry };
        });

        const ungrouped = itemEntries
            .filter((e) => !e.group)
            .map((e) => e.entry);

        const grouped = new Map<string, FieldSelectItem[]>();
        for (const { group, entry } of itemEntries) {
            if (group) {
                const existing = grouped.get(group);
                if (existing) {
                    existing.push(entry);
                } else {
                    grouped.set(group, [entry]);
                }
            }
        }

        const groupedData = [...grouped.entries()].map(
            ([group, groupItems]) => ({
                group,
                items: groupItems,
            }),
        );




        const addEntries: FieldSelectItem[] = sortedAddItems.map((i) => ({
            item: i,
            value: getItemId(i),
            label: getLabel(i, hasGrouping),
            tablePrefix: hasGrouping
                ? isField(i) && !isCustomDimension(i)
                    ? i.tableLabel
                    : isCustomDimension(i)
                      ? tableLabelMap.get(i.table)
                      : undefined
                : undefined,
            description: isField(i) ? i.description : undefined,
            disabled: inactiveItemIds.includes(getItemId(i)),
        }));



        const itemById = new Map(items.map((i) => [getItemId(i), i]));
        const suggestedEntries: FieldSelectItem[] = (suggestedItems ?? [])
            .flatMap((i) => {
                const known = itemById.get(getItemId(i));
                return known ? [known] : [];
            })
            .map((i) => ({
                item: i,
                value: getItemId(i),
                label: getLabel(i, hasGrouping),
                tablePrefix: hasGrouping
                    ? isField(i) && !isCustomDimension(i)
                        ? i.tableLabel
                        : isCustomDimension(i)
                          ? tableLabelMap.get(i.table)
                          : undefined
                    : undefined,
                description: isField(i) ? i.description : undefined,
                disabled: inactiveItemIds.includes(getItemId(i)),
            }));

        return [
            ...(suggestedEntries.length > 0
                ? [{ group: SUGGESTED_GROUP_LABEL, items: suggestedEntries }]
                : []),
            ...ungrouped,
            ...groupedData,
            ...(addEntries.length > 0
                ? [{ group: ADD_TO_QUERY_GROUP_LABEL, items: addEntries }]
                : []),
        ];
    }, [
        items,
        suggestedItems,
        sortedItems,
        sortedAddItems,
        hasGrouping,
        tableLabelMap,
        inactiveItemIds,
    ]);

    const renderOption = useCallback(
        ({ option, checked }: { option: ComboboxItem; checked?: boolean }) => {
            const fieldOption = option as FieldSelectItem;
            const fieldItem = fieldOption.item;
            return (
                <Tooltip
                    disabled={!fieldOption.description}
                    label={
                        <Text truncate size={rest.size}>
                            {fieldOption.description}
                        </Text>
                    }
                    position="top"
                    maw={400}
                    offset={-2}
                    openDelay={500}
                >
                    <Group wrap="nowrap" gap={rest.size} maw="100%">
                        <FieldIcon
                            className={classes.optionIcon}
                            item={fieldItem}
                        />
                        <Text
                            span
                            fz="xs"
                            size={rest.size}
                            style={{ wordBreak: 'normal' }}
                        >
                            {fieldOption.tablePrefix && (
                                <Text span inherit c="dimmed">
                                    {fieldOption.tablePrefix}{' '}
                                </Text>
                            )}
                            {fieldOption.label}
                        </Text>
                        {checked && (
                            <Box component="span" ml="auto" display="flex">
                                <CheckIcon size={12} />
                            </Box>
                        )}
                    </Group>
                </Tooltip>
            );
        },
        [rest.size],
    );

    return (
        <Select
            limit={FILTER_SELECT_LIMIT}
            filter={optionsFilter}
            ref={inputRef}
            w="100%"
            miw={250}
            searchable
            classNames={{
                groupLabel: classes.separatorLabel,
            }}
            renderOption={renderOption}
            leftSection={item ? <FieldIcon item={item} /> : undefined}
            placeholder={rest.placeholder ?? shuziBiTranslate("lightdash:native_filters_config_searchFieldPlaceholder")}
            allowDeselect={false}
            rightSectionPointerEvents={
                rest.clearable || rest.rightSection ? 'all' : 'none'
            }
            {...rest}
            {...(loading && {
                rightSection: <Loader size="xs" />,
                rightSectionPointerEvents: 'none' as const,
            })}
            value={selectedItemId}
            data={selectData}
            onChange={handleChange}
        />
    );
};


const FieldSelect = memo(FieldSelectComponent) as typeof FieldSelectComponent;

export default FieldSelect;
