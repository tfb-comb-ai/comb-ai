// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    FilterOperator,
    isDimensionValueInvalidDate,
    type FilterableField,
    type QuickFilterOperator,
    type ResultValue,
} from '@lightdash/common';
import { Group, Menu, Text } from '@mantine/core';
import { IconFilter, IconFilterX } from '@tabler/icons-react';
import { useCallback, type FC } from 'react';
import { useFilters } from '../../hooks/useFilters';
import useTracking from '../../providers/Tracking/useTracking';
import { EventName } from '../../types/Events';
import MantineIcon from '../common/MantineIcon';
import TruncatedText from '../common/TruncatedText';
import { useMetricQueryDataContext } from '../MetricQueryData/useMetricQueryDataContext';

const MAX_FILTER_VALUE_WIDTH = 250;

type Props = {
    item: FilterableField;
    value: ResultValue;
    onAddFilter?: (
        item: FilterableField,
        value: unknown,
        timezone: string | undefined,
        operator: QuickFilterOperator,
    ) => void;
};






const QuickFilterMenuItems: FC<Props> = ({ item, value, onAddFilter }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { addFilter: defaultAddFilter } = useFilters();
    const { resolvedTimezone } = useMetricQueryDataContext();
    const { track } = useTracking();

    const handleFilterByValue = useCallback(
        (operator: QuickFilterOperator) => {
            track({
                name: EventName.ADD_FILTER_CLICKED,
            });

            const filterValue =
                value.raw === undefined ||
                isDimensionValueInvalidDate(item, value)
                    ? null
                    : value.raw;

            (onAddFilter ?? defaultAddFilter)(
                item,
                filterValue,
                resolvedTimezone,
                operator,
            );
        },
        [track, onAddFilter, defaultAddFilter, item, value, resolvedTimezone],
    );

    return (
        <>
            {(
                [
                    {
                        label: shuziBiTranslate("lightdash:native_filters_crossFilter_showOnly"),
                        icon: IconFilter,
                        operator: FilterOperator.EQUALS,
                    },
                    {
                        label: shuziBiTranslate("lightdash:native_filters_crossFilter_exclude"),
                        icon: IconFilterX,
                        operator: FilterOperator.NOT_EQUALS,
                    },
                ] as const
            ).map(({ label, icon, operator }) => (
                <Menu.Item
                    key={operator}
                    leftSection={<MantineIcon icon={icon} />}
                    onClick={() => handleFilterByValue(operator)}
                >
                    <Group gap={4} wrap="nowrap">
                        <Text span>{label}</Text>
                        <TruncatedText
                            inline
                            fw="bold"
                            fz="inherit"
                            maxWidth={MAX_FILTER_VALUE_WIDTH}
                        >
                            {value.formatted}
                        </TruncatedText>
                    </Group>
                </Menu.Item>
            ))}
        </>
    );
};

export default QuickFilterMenuItems;
