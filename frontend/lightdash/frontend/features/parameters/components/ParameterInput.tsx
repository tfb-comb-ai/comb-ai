// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DimensionType,
    FieldType,
    getItemId,
    isLightdashParameterOption,
    resolveParameterDefault,
    type FilterableItem,
    type LightdashProjectParameter,
    type ParametersValuesMap,
    type ParameterValue,
} from '@lightdash/common';
import {
    Box,
    Group,
    MultiSelect,
    Select,
    type ComboboxItem,
    type ComboboxItemGroup,
} from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type FC,
} from 'react';
import { formatDisplayValue } from '../../../components/common/Filters/FilterInputs/utils';
import MantineIcon from '../../../components/common/MantineIcon';
import {
    MAX_AUTOCOMPLETE_RESULTS,
    useFieldValuesSafely,
} from '../../../hooks/useFieldValues';
import ParameterDateInput from './ParameterDateInput';
import styles from './ParameterInput.module.css';

type ParameterInputProps = {
    paramKey: string;
    parameter: LightdashProjectParameter;
    value: ParameterValue | null;
    onParameterChange: (paramKey: string, value: ParameterValue | null) => void;
    size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
    projectUuid?: string;
    parameterValues?: ParametersValuesMap;
    disabled?: boolean;
    isError?: boolean;
};

const parameterDimensionMap: Record<string, DimensionType> = {
    string: DimensionType.STRING,
    number: DimensionType.NUMBER,
    date: DimensionType.DATE,
};

const getDimensionType = (paramType: string | undefined): DimensionType => {
    if (!paramType) return DimensionType.STRING;

    return parameterDimensionMap[paramType] || DimensionType.STRING;
};

export const ParameterInput: FC<ParameterInputProps> = ({
    paramKey,
    parameter,
    value,
    onParameterChange,
    size,
    projectUuid,
    parameterValues,
    disabled,
    isError,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const multiSelectRef = useRef<HTMLInputElement>(null);

    const [search, setSearch] = useState('');
    const [forceRefresh, setForceRefresh] = useState<boolean>(false);


    const field: FilterableItem | undefined = useMemo(() => {
        if (parameter.options_from_dimension) {
            return {
                name: parameter.options_from_dimension.dimension,
                table: parameter.options_from_dimension.model,
                fieldType: FieldType.DIMENSION,
                type: getDimensionType(parameter.type),
                label:
                    parameter.label ||
                    parameter.options_from_dimension.dimension,
                tableLabel: parameter.options_from_dimension.model,
                sql: '',
                hidden: false,
            };
        }
        return undefined;
    }, [parameter.options_from_dimension, parameter.label, parameter.type]);

    const fieldId = field ? getItemId(field) : undefined;


    const shouldFetch = !!(
        parameter.options_from_dimension &&
        projectUuid &&
        field
    );

    const fieldValuesResult = useFieldValuesSafely(
        search,
        [],
        projectUuid,
        field,
        fieldId,
        undefined,
        true,
        forceRefresh,
        {
            refetchOnMount: 'always',
            enabled: parameter.type !== 'date',
        },
        parameterValues,
    );

    const { results, refreshedAt, refetch } = fieldValuesResult;

    useEffect(() => {
        if (forceRefresh && shouldFetch && refetch) {
            refetch().then().catch(console.error);
            setForceRefresh(false);
        }
    }, [forceRefresh, refetch, shouldFetch]);

    const fetchedResults = useMemo(
        () =>
            shouldFetch && results
                ? results.map(({ value: resultValue }) => resultValue)
                : [],
        [results, shouldFetch],
    );

    const fetchedLabelMap = useMemo(() => {
        const map = new Map<string, string>();
        if (shouldFetch && results) {
            results.forEach(({ value: resultValue, label }) => {
                if (label !== undefined) map.set(resultValue, label);
            });
        }
        return map;
    }, [results, shouldFetch]);

    const placeholder = useMemo(() => {
        const resolvedDefault = resolveParameterDefault(parameter);
        const defaultValues = resolvedDefault
            ? Array.isArray(resolvedDefault)
                ? resolvedDefault
                : [resolvedDefault]
            : undefined;
        return defaultValues
            ? `${
                  parameter.multiple
                      ? defaultValues.join(', ')
                      : defaultValues[0]
              } (default)`
            : 'Choose value...';
    }, [parameter]);

    const currentStringValues = useMemo((): string[] => {
        if (parameter.type !== 'string' || value == null) return [];
        return (Array.isArray(value) ? value : [value]).map(String);
    }, [value, parameter.type]);

    const currentNumberValues = useMemo((): number[] => {
        if (parameter.type !== 'number' || value == null) return [];
        return (Array.isArray(value) ? value : [value])
            .map((v) => (typeof v === 'number' ? v : Number(v)))
            .filter((n): n is number => !isNaN(n) && isFinite(n));
    }, [value, parameter.type]);

    const currentDateValues = useMemo((): string[] => {
        if (parameter.type !== 'date' || value == null) return [];


        return (Array.isArray(value) ? value : [value]).map(String);
    }, [value, parameter.type]);


    const currentValues =
        parameter.type === 'number'
            ? currentNumberValues
            : parameter.type === 'date'
              ? currentDateValues
              : currentStringValues;

    const optionsData = useMemo(() => {
        const parameterOptions = parameter.options ?? [];


        if (parameter.allow_custom_values) {


            const filteredCurrentValues = currentValues.filter(
                (option, index, self) =>
                    self.indexOf(option) === index &&
                    !fetchedResults.includes(String(option)) &&
                    !parameterOptions.some((opt) =>
                        isLightdashParameterOption(opt)
                            ? String(opt.value) === String(option)
                            : String(opt) === String(option),
                    ),
            );

            return [...parameterOptions, ...filteredCurrentValues];
        }


        return [...parameterOptions];
    }, [
        parameter.options,
        parameter.allow_custom_values,
        currentValues,
        fetchedResults,
    ]);


    const handleCreateValue = useCallback(
        (newValue: string) => {
            if (!parameter.allow_custom_values || !newValue.trim()) return;

            const trimmedValue = newValue.trim();

            if (parameter.type === 'number') {
                const numValue = Number(trimmedValue);

                if (isNaN(numValue) || !isFinite(numValue)) return;

                if (parameter.multiple) {
                    onParameterChange(paramKey, [
                        ...currentNumberValues,
                        numValue,
                    ]);
                } else {
                    onParameterChange(paramKey, numValue);
                }
            } else if (parameter.type === 'date') {

                const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
                if (!isoDateRegex.test(trimmedValue)) return;


                const date = new Date(trimmedValue);
                if (isNaN(date.getTime())) return;


                if (!parameter.multiple) {
                    onParameterChange(paramKey, trimmedValue);
                }
            } else {
                if (parameter.multiple) {
                    onParameterChange(paramKey, [
                        ...currentStringValues,
                        trimmedValue,
                    ]);
                } else {
                    onParameterChange(paramKey, trimmedValue);
                }
            }
        },
        [
            parameter.allow_custom_values,
            parameter.multiple,
            parameter.type,
            currentStringValues,
            currentNumberValues,
            onParameterChange,
            paramKey,
        ],
    );

    const searchedMaxResults =
        shouldFetch && fetchedResults.length >= MAX_AUTOCOMPLETE_RESULTS;

    const selectData = useMemo(() => {
        const baseItems = shouldFetch
            ? optionsData.filter(
                  (option) =>
                      typeof option === 'object' ||
                      (option !== '__refresh__' && option !== '__create__'),
              )
            : optionsData;


        const regularItems = baseItems.map((option) => {
            if (isLightdashParameterOption(option)) {
                return {
                    value: String(option.value),
                    label: option.label,
                };
            }
            return {
                value: String(option),
                label: formatDisplayValue(String(option)),
            };
        });

        const fetchedItems =
            fetchedResults.length > 0
                ? [
                      {
                          group: 'Dimension values',
                          items: [...fetchedResults]
                              .sort((a, b) => {
                                  const aLabel = fetchedLabelMap.get(a) ?? a;
                                  const bLabel = fetchedLabelMap.get(b) ?? b;
                                  return aLabel.localeCompare(bLabel);
                              })
                              .map((option) => ({
                                  value: option,
                                  label:
                                      fetchedLabelMap.get(option) ??
                                      formatDisplayValue(option),
                              })),
                      } satisfies ComboboxItemGroup<ComboboxItem>,
                  ]
                : [];

        const specialItems = [];


        if (
            parameter.allow_custom_values &&
            search &&
            search.trim() &&
            !baseItems.some(
                (option) =>
                    String(option).toLowerCase() === search.toLowerCase(),
            ) &&
            !fetchedResults.some(
                (option) => option.toLowerCase() === search.toLowerCase(),
            )
        ) {
            specialItems.push({
                value: '__create__',
                label: shuziBiTranslate("lightdash:template_03c4f39cdf4f", {v0: String(search.trim())}),
            });
        }


        if (shouldFetch) {
            specialItems.push({
                value: '__refresh__',
                label: shuziBiTranslate("lightdash:ui_refresh_placeholder_1a412e7c"),
            });
        }

        return [...regularItems, ...fetchedItems, ...specialItems];
    }, [
        fetchedResults,
        fetchedLabelMap,
        shouldFetch,
        optionsData,
        parameter.allow_custom_values,
        search,
    , shuziBiLocale]);

    const renderOption = useCallback(
        ({ option }: { option: { value: string; label: string } }) => {
            if (option.value === '__refresh__' && shouldFetch && refreshedAt) {
                const refreshLabel = `${
                    searchedMaxResults
                        ? `Showing first ${MAX_AUTOCOMPLETE_RESULTS} results. `
                        : ''
                }Options loaded at ${refreshedAt.toLocaleTimeString()} - ↻ Click to refresh`;

                return (
                    <Box fz="xs" className={styles.refreshItem}>
                        {refreshLabel}
                    </Box>
                );
            }
            if (option.value === '__create__') {

                const query = option.label.match(/^Add "(.+)"$/)?.[1] || '';
                return (
                    <div className={styles.createItem}>
                        <Group gap="xxs" c="blue" fz="sm">
                            <MantineIcon
                                icon={IconPlus}
                                color="blue"
                                size="sm"
                            /> <ShuziBiText i18nKey="lightdash:ui_add_18cfe00a" />{query}"
                        </Group>
                    </div>
                );
            }
            return <div>{option.label}</div>;
        },
        [shouldFetch, refreshedAt, searchedMaxResults],
    );

    const handleChange = useCallback(
        (newValues: string | string[] | null) => {

            if (
                newValues === '__refresh__' ||
                (Array.isArray(newValues) && newValues.includes('__refresh__'))
            ) {
                setForceRefresh(true);
                return;
            }


            if (
                newValues === '__create__' ||
                (Array.isArray(newValues) && newValues.includes('__create__'))
            ) {
                if (search && search.trim()) {
                    handleCreateValue(search.trim());
                    setSearch('');
                }
                return;
            }


            let finalValue: ParameterValue | null = newValues;


            if (parameter.type === 'number' && newValues !== null) {
                if (Array.isArray(newValues)) {

                    const validNumbers = newValues
                        .map((v) => Number(v))
                        .filter((num) => !isNaN(num) && isFinite(num));


                    finalValue = validNumbers.length > 0 ? validNumbers : null;
                } else {
                    const num = Number(newValues);

                    if (!isNaN(num) && isFinite(num)) {
                        finalValue = num;
                    } else {

                        finalValue = null;
                    }
                }
            }


            if (
                !parameter.multiple &&
                finalValue !== null &&
                Array.isArray(finalValue)
            ) {
                finalValue =
                    finalValue.length > 0
                        ? finalValue[finalValue.length - 1]
                        : null;
            }

            onParameterChange(paramKey, finalValue);


            if (!parameter.multiple && finalValue && multiSelectRef.current) {
                multiSelectRef.current.blur();
            }
        },
        [
            parameter.multiple,
            parameter.type,
            paramKey,
            onParameterChange,
            search,
            handleCreateValue,
        ],
    );


    if (parameter.type === 'date' && !parameter.multiple) {
        return (
            <ParameterDateInput
                paramKey={paramKey}
                parameter={parameter}
                currentValue={currentDateValues[0] ?? null}
                onParameterChange={onParameterChange}
                size={size}
                disabled={disabled}
                isError={isError}
            />
        );
    }


    if (parameter.multiple) {
        return (
            <MultiSelect
                ref={multiSelectRef}
                data={selectData}
                value={currentValues.map(String)}
                onChange={handleChange}
                searchValue={
                    shouldFetch || parameter.allow_custom_values
                        ? search
                        : undefined
                }
                onSearchChange={
                    shouldFetch || parameter.allow_custom_values
                        ? setSearch
                        : undefined
                }
                placeholder={currentValues.length > 0 ? undefined : placeholder}
                size={size}
                searchable
                clearable
                disabled={disabled}
                error={isError}
                hidePickedOptions
                maxDropdownHeight={200}
                renderOption={
                    shouldFetch || parameter.allow_custom_values
                        ? renderOption
                        : undefined
                }
                comboboxProps={{
                    withinPortal: false,
                    zIndex: 10000,
                    position: 'bottom-start',
                    offset: 5,
                }}
            />
        );
    }

    return (
        <Select
            ref={multiSelectRef}
            data={selectData}
            value={currentValues.length > 0 ? String(currentValues[0]) : null}
            onChange={handleChange}
            searchValue={
                shouldFetch || parameter.allow_custom_values
                    ? search
                    : undefined
            }
            onSearchChange={
                shouldFetch || parameter.allow_custom_values
                    ? setSearch
                    : undefined
            }
            placeholder={placeholder}
            size={size}
            searchable
            clearable
            disabled={disabled}
            error={isError}
            maxDropdownHeight={200}
            renderOption={
                shouldFetch || parameter.allow_custom_values
                    ? renderOption
                    : undefined
            }
            comboboxProps={{
                withinPortal: false,
                zIndex: 10000,
                position: 'bottom-start',
                offset: 5,
            }}
        />
    );
};
