// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getItemId,
    getDataAppVizFieldIds,
    isCustomDimension,
    isDimension,
    isMetric,
    isTableCalculation,
    type DataAppVizField,
    type DataAppVizFieldMapping,
    type Item,
    type ItemsMap,
} from '@lightdash/common';
import { Group, Stack, Text } from '@mantine/core';
import { useId, useMemo, type FC } from 'react';
import { poolKeyForSlot } from '../../../features/chartTypes/utils/autoMapDataAppVizFields';
import { getDataAppVizFieldItems } from '../../../features/chartTypes/utils/getDataAppVizFieldItems';
import FieldSelect from '../../common/FieldSelect';
import { Config } from '../common/Config';
import { useAddFieldsToQuery } from '../common/useAddFieldsToQuery';
import DataAppVizFieldGuidance, {
    DataAppVizFieldHelp,
} from './DataAppVizFieldGuidance';
import OrderedDataAppVizFieldSelect from './OrderedDataAppVizFieldSelect';

type Props = {
    itemsMap: ItemsMap;

    fields: DataAppVizField[];

    fieldMapping: DataAppVizFieldMapping;
    onFieldChange: (
        fieldName: string,
        fieldId: string | string[] | null,
    ) => void;
};







const DataAppVizSettings: FC<Props> = ({
    itemsMap,
    fields,
    fieldMapping,
    onFieldChange,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const guidanceIdPrefix = useId();
    const { addableItems, addFieldToQuery, isFieldPending } =
        useAddFieldsToQuery();

    const { dimensions, metrics } = useMemo(
        () => getDataAppVizFieldItems(itemsMap),
        [itemsMap],
    );


    const addPools = useMemo(() => {
        const dimension = addableItems.filter(
            (item) => isDimension(item) || isCustomDimension(item),
        );
        const metric = addableItems.filter(
            (item) => isMetric(item) || isTableCalculation(item),
        );
        return { dimension, metric, column: [...metric, ...dimension] };
    }, [addableItems]);
    const itemPools = {
        dimension: dimensions,
        metric: metrics,
        column: [...metrics, ...dimensions],
    };
    const fieldItems = (field: DataAppVizField): Item[] =>
        itemPools[poolKeyForSlot(field)];

    return (
        <Stack>
            {fields.length === 0 && (
                <Text c="dimmed" size="sm"> <ShuziBiText i18nKey="lightdash:ui_this_chart_type_has_no_fields_to_map_0dff3787" /> </Text>
            )}

            {fields.map((field) => {
                const guidanceId = field.description?.trim()
                    ? `${guidanceIdPrefix}-${field.name}`
                    : undefined;
                const items = fieldItems(field);
                const addItems = addPools[poolKeyForSlot(field)];
                const selectedValue = fieldMapping[field.name];
                const selectedIds = getDataAppVizFieldIds(selectedValue);
                const selectedItem =
                    typeof selectedValue === 'string'
                        ? (items.find((i) => getItemId(i) === selectedValue) ??
                          addItems.find((i) => getItemId(i) === selectedValue))
                        : undefined;
                return (
                    <Config key={field.name}>
                        <Config.Section>
                            {field.multiple ? (
                                <OrderedDataAppVizFieldSelect
                                    header={
                                        <Stack gap={2} flex={1}>
                                            <Group gap="xxs">
                                                <Config.Heading>
                                                    {field.label}
                                                </Config.Heading>
                                                <DataAppVizFieldHelp
                                                    field={field}
                                                />
                                            </Group>
                                            <DataAppVizFieldGuidance
                                                field={field}
                                                id={guidanceId}
                                            />
                                        </Stack>
                                    }
                                    label={field.label}
                                    items={items}
                                    addItems={addItems}
                                    selectedIds={selectedIds}
                                    describedBy={guidanceId}
                                    addDisabled={
                                        items.length === 0 &&
                                        addItems.length === 0
                                    }
                                    emptyPlaceholder={`You need at least one ${poolKeyForSlot(field)} in your chart to set this field`}
                                    isFieldPending={isFieldPending}
                                    onAddToQuery={addFieldToQuery}
                                    onChange={(ids) =>
                                        onFieldChange(field.name, ids)
                                    }
                                />
                            ) : (
                                <>
                                    <Group gap="xxs">
                                        <Config.Heading>
                                            {field.label}
                                        </Config.Heading>
                                        <DataAppVizFieldHelp field={field} />
                                    </Group>
                                    <DataAppVizFieldGuidance
                                        field={field}
                                        id={guidanceId}
                                    />
                                    <FieldSelect
                                        size="xs"
                                        aria-label={field.label}
                                        aria-describedby={guidanceId}



                                        placeholder={
                                            items.length === 0 &&
                                            addItems.length === 0
                                                ? shuziBiTranslate("lightdash:template_630e1166d0f7", {v0: String(poolKeyForSlot(field))})
                                                : shuziBiTranslate("lightdash:template_58661820dfdc", {v0: String(field.label.toLowerCase())})
                                        }
                                        disabled={
                                            items.length === 0 &&
                                            addItems.length === 0
                                        }
                                        item={selectedItem}
                                        items={items}
                                        addItems={addItems}
                                        loading={
                                            typeof selectedValue === 'string' &&
                                            isFieldPending(selectedValue)
                                        }
                                        onChange={(newField) => {
                                            if (
                                                newField &&
                                                !items.some(
                                                    (i) =>
                                                        getItemId(i) ===
                                                        getItemId(newField),
                                                )
                                            ) {
                                                addFieldToQuery(newField);
                                            }
                                            onFieldChange(
                                                field.name,
                                                newField
                                                    ? getItemId(newField)
                                                    : null,
                                            );
                                        }}
                                        clearable={!field.required}
                                        hasGrouping
                                    />
                                </>
                            )}
                        </Config.Section>
                    </Config>
                );
            })}
        </Stack>
    );
};

export default DataAppVizSettings;
