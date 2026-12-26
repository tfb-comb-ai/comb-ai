// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getItemId,
    getItemLabelWithoutTableName,
    type Item,
} from '@lightdash/common';
import { CloseButton, Group, Loader, Stack, Tooltip } from '@mantine/core';
import { type FC, type ReactNode } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { AddButton } from '../common/AddButton';

type Props = {
    header: ReactNode;
    label: string;
    items: Item[];
    addItems?: Item[];
    selectedIds: string[];
    addDisabled: boolean;
    addPosition?: 'header' | 'footer';
    emptyPlaceholder?: string;
    describedBy?: string;
    isFieldPending?: (id: string) => boolean;
    onAddToQuery?: (item: Item) => void;
    onChange: (ids: string[]) => void;
};


const OrderedDataAppVizFieldSelect: FC<Props> = ({
    header,
    label,
    items,
    addItems,
    selectedIds,
    addDisabled,
    addPosition = 'header',
    emptyPlaceholder = 'No fields available',
    describedBy,
    isFieldPending,
    onAddToQuery,
    onChange,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const allItems = [...items, ...(addItems ?? [])];
    const hasAvailableItem = allItems.some(
        (item) => !selectedIds.includes(getItemId(item)),
    );

    const add = () => {
        const next = allItems.find(
            (item) => !selectedIds.includes(getItemId(item)),
        );
        if (!next) return;
        const id = getItemId(next);
        if (!items.some((item) => getItemId(item) === id)) {
            onAddToQuery?.(next);
        }
        onChange([...selectedIds, id]);
    };

    const addButton = (
        <AddButton
            aria-label={shuziBiTranslate("lightdash:template_b69dceff3cf8", {v0: String(label.toLowerCase())})}
            disabled={addDisabled || !hasAvailableItem}
            onClick={add}
        />
    );

    const replace = (index: number, item: Item | undefined) => {
        const currentId = selectedIds[index];
        if (!item) {
            onChange(selectedIds.filter((id) => id !== currentId));
            return;
        }
        const id = getItemId(item);
        if (id === currentId || selectedIds.includes(id)) return;
        if (!items.some((candidate) => getItemId(candidate) === id)) {
            onAddToQuery?.(item);
        }
        const next = [...selectedIds];
        next[index] = id;
        onChange(next);
    };

    return (
        <Stack gap="xs">
            {(header !== null || addPosition === 'header') && (
                <Group justify="space-between" gap="xs" wrap="nowrap">
                    {header}
                    {addPosition === 'header' && addButton}
                </Group>
            )}
            {selectedIds.length === 0 && addDisabled && (
                <FieldSelect
                    size="xs"
                    disabled
                    placeholder={emptyPlaceholder}
                    items={[]}
                    onChange={() => {}}
                />
            )}
            {selectedIds.flatMap((id, index) => {
                const item = allItems.find(
                    (candidate) => getItemId(candidate) === id,
                );
                if (!item) return [];
                const itemLabel = getItemLabelWithoutTableName(item);
                return [
                    <FieldSelect
                        key={id}
                        size="xs"
                        aria-label={`${label}: ${itemLabel}`}
                        aria-describedby={describedBy}
                        placeholder={shuziBiTranslate("lightdash:template_58661820dfdc", {v0: String(label.toLowerCase())})}
                        item={item}
                        items={items}
                        addItems={addItems}
                        inactiveItemIds={selectedIds.filter(
                            (selectedId) => selectedId !== id,
                        )}
                        onChange={(newItem) => replace(index, newItem)}
                        hasGrouping
                        rightSectionPointerEvents="all"
                        rightSectionWidth={isFieldPending?.(id) ? 48 : 28}
                        rightSection={
                            <Group gap={2} wrap="nowrap">
                                {isFieldPending?.(id) && (
                                    <Tooltip
                                        label={shuziBiTranslate("lightdash:ui_adding_field_to_query_552a7af6")}
                                        openDelay={300}
                                    >
                                        <Loader size="xs" />
                                    </Tooltip>
                                )}
                                <CloseButton
                                    aria-label={shuziBiTranslate("lightdash:template_86790c6d4f11", {v0: String(itemLabel)})}
                                    size="xs"
                                    onClick={() => replace(index, undefined)}
                                />
                            </Group>
                        }
                    />,
                ];
            })}
            {addPosition === 'footer' && <Group>{addButton}</Group>}
        </Stack>
    );
};

export default OrderedDataAppVizFieldSelect;
