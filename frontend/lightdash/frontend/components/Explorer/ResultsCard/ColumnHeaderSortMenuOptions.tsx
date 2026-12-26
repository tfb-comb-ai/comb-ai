// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    type CustomDimension,
    type Field,
    type TableCalculation,
} from '@lightdash/common';
import { Menu, Text } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { type FC } from 'react';
import {
    getSortDirectionOrder,
    getSortLabel,
    type SortDirection,
} from '../../../utils/sortUtils';
import MantineIcon from '../../common/MantineIcon';

type Props = {
    item: Field | TableCalculation | CustomDimension;
    selectedDirection: SortDirection | undefined;
    onSelect: (direction: SortDirection) => void;

    onRemove?: () => void;
};

const ColumnHeaderSortMenuOptions: FC<Props> = ({
    item,
    selectedDirection,
    onSelect,
    onRemove,
}) => {
    return (
        <>
            <Menu.Label><ShuziBiText i18nKey="lightdash:ui_sorting_7e1257c2" /></Menu.Label>
            {getSortDirectionOrder(item).map((direction) => {
                const isActive = selectedDirection === direction;
                return (
                    <Menu.Item
                        key={direction}
                        leftSection={
                            isActive ? (
                                <MantineIcon icon={IconCheck} />
                            ) : undefined
                        }
                        disabled={isActive}
                        onClick={() => onSelect(direction)}
                    > <ShuziBiText i18nKey="lightdash:ui_sort_f1165d1c" />{' '}
                        <Text span fw="bold">
                            {getSortLabel(item, direction)}
                        </Text>
                    </Menu.Item>
                );
            })}
            {onRemove && selectedDirection !== undefined && (
                <>
                    <Menu.Divider />
                    <Menu.Item color="red" onClick={onRemove}> <ShuziBiText i18nKey="lightdash:ui_remove_sort_be5cb71b" /> </Menu.Item>
                </>
            )}
        </>
    );
};

export default ColumnHeaderSortMenuOptions;
