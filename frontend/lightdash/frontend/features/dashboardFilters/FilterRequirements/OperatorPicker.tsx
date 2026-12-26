// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    getFilterRuleWithDefaultValue,
    type DashboardFilterRule,
    type FilterableItem,
    type FilterType,
} from '@lightdash/common';
import { Menu, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { useMemo, type FC } from 'react';
import { getFilterOperatorOptions } from '../../../components/common/Filters/FilterInputs/utils';
import MantineIcon from '../../../components/common/MantineIcon';
import classes from './OperatorPicker.module.css';

type Props = {
    filterType: FilterType;
    field: FilterableItem | undefined;
    member: DashboardFilterRule;

    label: string;
    onChange: (newRule: DashboardFilterRule) => void;
    onOpen?: () => void;
    onClose?: () => void;
};







const OperatorPicker: FC<Props> = ({
    filterType,
    field,
    member,
    label,
    onChange,
    onOpen,
    onClose,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const options = useMemo(
        () => getFilterOperatorOptions(filterType, field),
        [filterType, field],
    );
    const currentLabel =
        options.find((option) => option.value === member.operator)?.label ??
        member.operator;

    return (
        <Menu position="bottom-start" onOpen={onOpen} onClose={onClose}>
            <Menu.Target>
                <UnstyledButton
                    className={classes.operatorButton}
                    aria-label={shuziBiTranslate("lightdash:template_a511fa008f64", {v0: String(label)})}
                >
                    {currentLabel}
                    <MantineIcon icon={IconChevronDown} size={12} />
                </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown className={classes.dropdown}>
                {options.map((option) => (
                    <Menu.Item
                        key={option.value}
                        fz="xs"
                        rightSection={
                            option.value === member.operator ? (
                                <MantineIcon
                                    icon={IconCheck}
                                    size={12}
                                    color="blue.6"
                                />
                            ) : undefined
                        }
                        onClick={() => {
                            if (option.value === member.operator) return;




                            onChange(
                                getFilterRuleWithDefaultValue(
                                    filterType,
                                    field,
                                    {
                                        ...member,
                                        operator: option.value,
                                    },
                                    null,
                                ),
                            );
                        }}
                    >
                        {option.label}
                    </Menu.Item>
                ))}
            </Menu.Dropdown>
        </Menu>
    );
};

export default OperatorPicker;
