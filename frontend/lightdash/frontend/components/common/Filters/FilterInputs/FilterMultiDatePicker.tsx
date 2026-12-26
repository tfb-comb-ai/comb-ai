// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Pill, PillsInput, Popover } from '@mantine/core';
import { type DayOfWeek } from '@mantine/dates';
import { useDisclosure } from '@mantine/hooks';
import {
    useCallback,
    useMemo,
    useState,
    type FC,
    type KeyboardEvent,
} from 'react';
import { type FilterPopoverProps } from '../context';
import FilterMultiDateCalendar from './FilterMultiDateCalendar';
import classes from './FilterMultiDatePicker.module.css';
import {
    formatTimeFrameLabel,
    normalizeTimeFrameValues,
    parseTypedTimeFrameValue,
    type MultiDateTimeFrame,
} from './FilterMultiDatePicker.utils';
import InvalidDateInput from './InvalidDateInput';

type Props = {
    timeFrame: MultiDateTimeFrame;
    values: Date[];
    onChange: (values: Date[]) => void;
    firstDayOfWeek: DayOfWeek;
    placeholder?: string;
    disabled?: boolean;
    invalidValue?: string;
    popoverProps?: FilterPopoverProps;
    'data-autofocus'?: boolean;
};






const FilterMultiDatePicker: FC<Props> = ({
    timeFrame,
    values,
    onChange,
    firstDayOfWeek,
    placeholder,
    disabled,
    invalidValue,
    popoverProps,
    'data-autofocus': dataAutofocus,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [opened, { open, close }] = useDisclosure(false);
    const [search, setSearch] = useState('');

    const selectedValues = useMemo(
        () => normalizeTimeFrameValues(values, timeFrame, firstDayOfWeek),
        [values, timeFrame, firstDayOfWeek],
    );

    const openPopover = useCallback(() => {
        if (disabled || opened) return;
        open();
    }, [disabled, opened, open]);

    const handlePopoverChange = useCallback(
        (nextOpened: boolean) => {
            if (nextOpened) {
                open();
            } else {
                close();
            }
        },
        [close, open],
    );

    const handleChange = useCallback(
        (nextValues: Date[]) => {
            onChange(
                normalizeTimeFrameValues(nextValues, timeFrame, firstDayOfWeek),
            );
        },
        [onChange, timeFrame, firstDayOfWeek],
    );

    const handleRemove = useCallback(
        (valueToRemove: Date) => {
            handleChange(
                selectedValues.filter(
                    (value) => value.getTime() !== valueToRemove.getTime(),
                ),
            );
        },
        [handleChange, selectedValues],
    );

    const commitSearch = useCallback(() => {
        if (search.trim() === '') return;
        const parsed = parseTypedTimeFrameValue(search.trim(), timeFrame);
        setSearch('');
        if (!parsed) return;
        handleChange([...selectedValues, parsed]);
    }, [handleChange, selectedValues, search, timeFrame]);

    const handleKeyDown = useCallback(
        (event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                commitSearch();
                return;
            }
            if (
                event.key === 'Backspace' &&
                search === '' &&
                selectedValues.length > 0
            ) {
                event.preventDefault();
                handleRemove(selectedValues[selectedValues.length - 1]);
            }
        },
        [commitSearch, handleRemove, selectedValues, search],
    );



    if (invalidValue) {
        return (
            <InvalidDateInput
                value={invalidValue}
                disabled={disabled}
                popoverProps={popoverProps}
                autoFocus={dataAutofocus}
            >
                {({ close: closeInvalid }) => (
                    <FilterMultiDateCalendar
                        timeFrame={timeFrame}
                        firstDayOfWeek={firstDayOfWeek}
                        values={[]}
                        onChange={(nextValues) => {
                            handleChange(nextValues);
                            closeInvalid();
                        }}
                    />
                )}
            </InvalidDateInput>
        );
    }

    return (
        <Popover
            {...popoverProps}
            opened={opened}
            onChange={handlePopoverChange}
        >
            <Popover.Target>
                <PillsInput
                    w="100%"
                    size="xs"
                    disabled={disabled}
                    classNames={{ input: classes.pillsInput }}
                    onClick={openPopover}
                >
                    <Pill.Group>
                        {selectedValues.map((value) => {
                            const label = formatTimeFrameLabel(
                                value,
                                timeFrame,
                            );
                            return (
                                <Pill
                                    key={value.getTime()}
                                    withRemoveButton={!disabled}
                                    disabled={disabled}
                                    onRemove={() => handleRemove(value)}
                                    removeButtonProps={{
                                        'aria-label': shuziBiTranslate("lightdash:template_86790c6d4f11", {v0: String(label)}),
                                        'aria-hidden': false,
                                    }}
                                >
                                    {label}
                                </Pill>
                            );
                        })}
                        <PillsInput.Field
                            data-autofocus={dataAutofocus}
                            value={search}
                            disabled={disabled}
                            placeholder={
                                selectedValues.length > 0
                                    ? undefined
                                    : placeholder
                            }
                            onChange={(event) =>
                                setSearch(event.currentTarget.value)
                            }
                            onFocus={openPopover}
                            onBlur={commitSearch}
                            onKeyDown={handleKeyDown}
                        />
                    </Pill.Group>
                </PillsInput>
            </Popover.Target>
            <Popover.Dropdown>
                <FilterMultiDateCalendar
                    timeFrame={timeFrame}
                    firstDayOfWeek={firstDayOfWeek}
                    values={selectedValues}
                    onChange={handleChange}
                />
            </Popover.Dropdown>
        </Popover>
    );
};

export default FilterMultiDatePicker;
