// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    CartesianSeriesType,
    getItemId,
    isCustomDimension,
    isDimension,
    isNumericItem,
    replaceStringInArray,
    StackType,
    type CustomDimension,
    type Field,
    type TableCalculation,
} from '@lightdash/common';
import {
    TextInput,
    ActionIcon,
    CloseButton,
    Group,
    SegmentedControl,
    Stack,
    Tooltip,
} from '@mantine/core';
import { IconRotate360 } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import { EMPTY_X_AXIS } from '../../../../hooks/cartesianChartConfig/useCartesianChartConfig';
import FieldSelect from '../../../common/FieldSelect';
import MantineIcon from '../../../common/MantineIcon';
import { NumberInput } from '../../../common/NumberInput';
import { isCartesianVisualizationConfig } from '../../../LightdashVisualization/types';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import { AddButton } from '../../common/AddButton';
import { Config } from '../../common/Config';
import { RowLimitControls } from '../../common/RowLimitControls';
import { useAddFieldsToQuery } from '../../common/useAddFieldsToQuery';
import { MAX_PIVOTS } from '../../TableConfigPanel/constants';

type Props = {
    items: (Field | TableCalculation | CustomDimension)[];
};

export const Layout: FC<Props> = ({ items }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig, pivotDimensions, setPivotDimensions } =
        useVisualizationContext();
    const { addableItems, addFieldToQuery, isFieldPending } =
        useAddFieldsToQuery();

    const isCartesianChart =
        isCartesianVisualizationConfig(visualizationConfig);


    const isAddableField = useCallback(
        (value: Field | TableCalculation | CustomDimension) =>
            !items.some((i) => getItemId(i) === getItemId(value)),
        [items],
    );

    const cartesianType = isCartesianChart
        ? visualizationConfig.chartConfig.dirtyChartType
        : undefined;

    const canBeStacked =
        cartesianType !== CartesianSeriesType.LINE &&
        cartesianType !== CartesianSeriesType.SCATTER;


    const initialStackMode = useMemo(() => {
        if (!isCartesianChart) return StackType.NONE;
        const { validConfig } = visualizationConfig.chartConfig;
        const stackValue = validConfig?.layout?.stack;


        if (stackValue === true) return StackType.NORMAL;
        if (stackValue === false) return StackType.NONE;


        return stackValue || StackType.NONE;
    }, [isCartesianChart, visualizationConfig.chartConfig]);


    const [currentStackMode, setCurrentStackMode] =
        useState<string>(initialStackMode);


    useEffect(() => {
        setCurrentStackMode(initialStackMode);
    }, [initialStackMode]);


    const xAxisField = useMemo(() => {
        if (!isCartesianChart) return undefined;
        const { dirtyLayout } = visualizationConfig.chartConfig;

        return (
            items.find((item) => getItemId(item) === dirtyLayout?.xField) ??
            addableItems.find((item) => getItemId(item) === dirtyLayout?.xField)
        );
    }, [items, addableItems, isCartesianChart, visualizationConfig]);

    const isXAxisFieldNumeric = useMemo(
        () => isNumericItem(xAxisField),
        [xAxisField],
    );


    const yFields = useMemo(() => {
        if (!isCartesianChart) return [];
        const { dirtyLayout } = visualizationConfig.chartConfig;

        return dirtyLayout?.yField || [];
    }, [isCartesianChart, visualizationConfig]);

    const yActiveField = useCallback(
        (field: string) => {
            return (
                items.find((item) => getItemId(item) === field) ??
                addableItems.find((item) => getItemId(item) === field)
            );
        },
        [items, addableItems],
    );

    const availableYFields = useMemo(() => {
        if (!isCartesianChart) return [];

        const { dirtyLayout } = visualizationConfig.chartConfig;

        return items.filter(
            (item) => !dirtyLayout?.yField?.includes(getItemId(item)),
        );
    }, [isCartesianChart, items, visualizationConfig]);

    const addableYItems = useMemo(
        () => addableItems.filter((item) => !yFields.includes(getItemId(item))),
        [addableItems, yFields],
    );


    const availableDimensions = useMemo(() => {
        return items.filter(
            (item) => isDimension(item) || isCustomDimension(item),
        );
    }, [items]);

    const chartHasMetricOrTableCalc = useMemo(() => {
        if (!isCartesianChart) return false;

        const { validConfig } = visualizationConfig.chartConfig;

        const yField = validConfig?.layout.yField;

        if (!yField) return false;

        return items.some(
            (item) => !isDimension(item) && yField.includes(getItemId(item)),
        );
    }, [isCartesianChart, items, visualizationConfig]);

    const availableGroupByDimensions = useMemo(
        () =>
            availableDimensions.filter(
                (item) =>
                    !pivotDimensions?.includes(getItemId(item)) &&
                    (!isCartesianChart ||
                        getItemId(item) !==
                            visualizationConfig.chartConfig.dirtyLayout
                                ?.xField),
            ),
        [
            availableDimensions,
            visualizationConfig.chartConfig,
            isCartesianChart,
            pivotDimensions,
        ],
    );

    const addableDimensions = useMemo(
        () =>
            addableItems.filter(
                (item) => isDimension(item) || isCustomDimension(item),
            ),
        [addableItems],
    );

    const addableGroupByDimensions = useMemo(
        () =>
            addableDimensions.filter(
                (item) =>
                    !pivotDimensions?.includes(getItemId(item)) &&
                    (!isCartesianChart ||
                        getItemId(item) !==
                            visualizationConfig.chartConfig.dirtyLayout
                                ?.xField),
            ),
        [
            addableDimensions,
            visualizationConfig.chartConfig,
            isCartesianChart,
            pivotDimensions,
        ],
    );

    const canAddPivot = useMemo(
        () =>
            chartHasMetricOrTableCalc &&
            availableGroupByDimensions.length +
                addableGroupByDimensions.length >
                0 &&
            (!pivotDimensions || pivotDimensions.length < MAX_PIVOTS),
        [
            availableGroupByDimensions.length,
            addableGroupByDimensions.length,
            pivotDimensions,
            chartHasMetricOrTableCalc,
        ],
    );

    const handleOnChangeOfXAxisField = useCallback(
        (newValue: Field | TableCalculation | CustomDimension | undefined) => {
            if (!isCartesianChart) return;
            const { setXField, setStacking } = visualizationConfig.chartConfig;

            if (newValue && isAddableField(newValue)) {
                addFieldToQuery(newValue);
            }

            const fieldId = newValue ? getItemId(newValue) : undefined;
            setXField(fieldId ?? undefined);

            if (
                newValue &&
                currentStackMode !== StackType.NONE &&
                isNumericItem(newValue)
            ) {
                setStacking(false);
                setCurrentStackMode(StackType.NONE);
            }
        },
        [
            isCartesianChart,
            visualizationConfig,
            currentStackMode,
            isAddableField,
            addFieldToQuery,
        ],
    );

    if (!isCartesianChart) return null;

    const {
        validConfig,
        dirtyLayout,
        setXField,
        setStacking,
        setFlipAxis,
        updateYField,
        removeSingleSeries,
        addSingleSeries,
        rowLimit,
        setRowLimit,
        columnLimit,
        setColumnLimit,
    } = visualizationConfig.chartConfig;

    const handleColumnLimitChange = (value: string | number) => {
        if (typeof value === 'number') {
            setColumnLimit(value);
        } else {
            setColumnLimit(undefined);
        }
    };

    return (
        <Stack>
            <Config>
                <Config.Section>
                    <Config.Group>
                        <Config.Heading>{`${
                            validConfig?.layout.flipAxes ? 'Y' : 'X'
                        }-axis`}</Config.Heading>
                        <Group gap="two">
                            <Tooltip label={shuziBiTranslate("lightdash:ui_flip_axes_b0c449f0")}>
                                <ActionIcon
                                    onClick={() =>
                                        setFlipAxis(!dirtyLayout?.flipAxes)
                                    }
                                    color="blue.4"
                                >
                                    <MantineIcon icon={IconRotate360} />
                                </ActionIcon>
                            </Tooltip>
                            {dirtyLayout?.xField === EMPTY_X_AXIS &&
                                (() => {
                                    const availableXField =
                                        items.find(
                                            (item) =>
                                                !pivotDimensions?.includes(
                                                    getItemId(item),
                                                ),
                                        ) ??
                                        addableItems.find(
                                            (item) =>
                                                !pivotDimensions?.includes(
                                                    getItemId(item),
                                                ),
                                        );
                                    return (
                                        <AddButton
                                            disabled={!availableXField}
                                            onClick={() => {
                                                if (availableXField) {
                                                    if (
                                                        isAddableField(
                                                            availableXField,
                                                        )
                                                    ) {
                                                        addFieldToQuery(
                                                            availableXField,
                                                        );
                                                    }
                                                    setXField(
                                                        getItemId(
                                                            availableXField,
                                                        ),
                                                    );
                                                }
                                            }}
                                        />
                                    );
                                })()}
                        </Group>
                    </Config.Group>
                    {dirtyLayout?.xField !== EMPTY_X_AXIS && (
                        <FieldSelect
                            data-testid="x-axis-field-select"
                            item={xAxisField}
                            items={items}
                            addItems={addableItems}
                            loading={isFieldPending(dirtyLayout?.xField)}
                            inactiveItemIds={pivotDimensions}
                            onChange={handleOnChangeOfXAxisField}
                            rightSection={
                                <CloseButton
                                    aria-label={shuziBiTranslate("lightdash:ui_clear_x_axis_field_4300529b")}
                                    size="xs"
                                    onClick={() => {
                                        setXField(EMPTY_X_AXIS);
                                    }}
                                />
                            }
                            hasGrouping
                        />
                    )}
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Config.Group>
                        <Config.Heading>{`${
                            validConfig?.layout.flipAxes ? 'X' : 'Y'
                        }-axis`}</Config.Heading>
                        {(availableYFields.length > 0 ||
                            addableYItems.length > 0) && (
                            <AddButton
                                onClick={() => {
                                    const nextYField =
                                        availableYFields[0] ?? addableYItems[0];
                                    if (!nextYField) return;
                                    if (isAddableField(nextYField)) {
                                        addFieldToQuery(nextYField);
                                    }
                                    addSingleSeries(getItemId(nextYField));
                                }}
                            />
                        )}
                    </Config.Group>

                    {yFields.map((field, index) => {
                        const activeField = yActiveField(field);
                        const yFieldsOptions = activeField
                            ? [activeField, ...availableYFields]
                            : availableYFields;
                        return (
                            <FieldSelect
                                key={`${field}-y-axis`}
                                data-testid="y-axis-field-select"
                                item={activeField}
                                items={yFieldsOptions}
                                addItems={addableYItems}
                                loading={isFieldPending(field)}
                                onChange={(newValue) => {
                                    if (newValue && isAddableField(newValue)) {
                                        addFieldToQuery(newValue);
                                    }
                                    updateYField(
                                        index,
                                        newValue ? getItemId(newValue) : '',
                                    );
                                }}
                                rightSection={
                                    yFields?.length !== 1 && (
                                        <CloseButton
                                            aria-label={shuziBiTranslate("lightdash:ui_remove_y_axis_field_b37bba26")}
                                            size="xs"
                                            onClick={() => {
                                                removeSingleSeries(index);
                                            }}
                                        />
                                    )
                                }
                                hasGrouping
                            />
                        );
                    })}
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Stack gap="xs">
                        <Config.Group>
                            <Group gap="one">
                                <Config.Heading><ShuziBiText i18nKey="lightdash:ui_group_ac016bc1" /></Config.Heading>
                            </Group>
                            {canAddPivot && (
                                <AddButton
                                    onClick={() => {
                                        const nextGroupField =
                                            availableGroupByDimensions[0] ??
                                            addableGroupByDimensions[0];
                                        if (!nextGroupField) return;
                                        if (isAddableField(nextGroupField)) {
                                            addFieldToQuery(nextGroupField);
                                        }
                                        setPivotDimensions([
                                            ...(pivotDimensions || []),
                                            getItemId(nextGroupField),
                                        ]);
                                    }}
                                />
                            )}
                        </Config.Group>
                        {!chartHasMetricOrTableCalc &&
                            !(pivotDimensions && !!pivotDimensions.length) && (
                                <FieldSelect
                                    items={[]}
                                    onChange={() => {}}
                                    disabled
                                    placeholder={shuziBiTranslate("lightdash:ui_you_need_at_least_one_metric_in_your_chart_to_add_a_group_942b8c2d")}
                                />
                            )}
                    </Stack>

                    <Stack gap="xs">
                        {pivotDimensions &&
                            pivotDimensions.map((pivotKey) => {

                                const groupSelectedField =
                                    availableDimensions.find(
                                        (item) => getItemId(item) === pivotKey,
                                    ) ??
                                    addableDimensions.find(
                                        (item) => getItemId(item) === pivotKey,
                                    );
                                const activeField = chartHasMetricOrTableCalc
                                    ? groupSelectedField
                                    : undefined;
                                const inactiveItemIds = dirtyLayout?.xField
                                    ? [dirtyLayout.xField, ...pivotDimensions]
                                    : pivotDimensions;

                                if (!groupSelectedField) {
                                    return (
                                        <TextInput
                                            size="xs"
                                            key={pivotKey}
                                            readOnly
                                            value={pivotKey}
                                            rightSectionPointerEvents="all"
                                            rightSection={
                                                <CloseButton
                                                    onMouseDown={(event) =>
                                                        event.preventDefault()
                                                    }
                                                    aria-label={shuziBiTranslate("lightdash:ui_remove_pivot_dimension_a4d8e1ec")}
                                                    size="xs"
                                                    onClick={() => {
                                                        setPivotDimensions(
                                                            pivotDimensions.filter(
                                                                (key) =>
                                                                    key !==
                                                                    pivotKey,
                                                            ),
                                                        );
                                                    }}
                                                />
                                            }
                                            error={'Invalid reference'}
                                        />
                                    );
                                }
                                return (
                                    <Group gap="xs" key={pivotKey}>
                                        <FieldSelect
                                            disabled={
                                                !chartHasMetricOrTableCalc
                                            }
                                            placeholder={shuziBiTranslate("lightdash:ui_select_a_field_to_group_by_ba808598")}
                                            item={activeField}
                                            items={availableDimensions}
                                            addItems={addableDimensions}
                                            loading={isFieldPending(pivotKey)}
                                            inactiveItemIds={inactiveItemIds.filter(
                                                (id) => id !== pivotKey,
                                            )}
                                            onChange={(newValue) => {
                                                if (!newValue) return;
                                                if (isAddableField(newValue)) {
                                                    addFieldToQuery(newValue);
                                                }
                                                setPivotDimensions(
                                                    pivotDimensions
                                                        ? replaceStringInArray(
                                                              pivotDimensions,
                                                              pivotKey,
                                                              getItemId(
                                                                  newValue,
                                                              ),
                                                          )
                                                        : [getItemId(newValue)],
                                                );
                                            }}
                                            rightSection={
                                                groupSelectedField && (
                                                    <CloseButton
                                                        aria-label={shuziBiTranslate("lightdash:ui_remove_pivot_dimension_a4d8e1ec")}
                                                        size="xs"
                                                        onClick={() => {
                                                            setPivotDimensions(
                                                                pivotDimensions.filter(
                                                                    (key) =>
                                                                        key !==
                                                                        pivotKey,
                                                                ),
                                                            );
                                                        }}
                                                    />
                                                )
                                            }
                                            hasGrouping
                                        />
                                    </Group>
                                );
                            })}
                    </Stack>
                    {canBeStacked && (
                        <Tooltip
                            label={shuziBiTranslate("lightdash:ui_x_axis_must_be_non_numeric_to_enable_stacking_283ab0a0")}
                            position="top-start"
                            disabled={!isXAxisFieldNumeric}
                        >
                            <Group gap="xs">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_stacking_381f3c69" /></Config.Label>
                                <SegmentedControl
                                    size="xs"
                                    disabled={isXAxisFieldNumeric}
                                    value={
                                        isXAxisFieldNumeric
                                            ? StackType.NONE
                                            : currentStackMode
                                    }
                                    onChange={(value) => {
                                        setCurrentStackMode(value);
                                        setStacking(value as StackType);
                                    }}
                                    data={[
                                        {
                                            label: shuziBiTranslate("lightdash:native_dateZoom_none"),
                                            value: StackType.NONE,
                                        },
                                        {
                                            label: shuziBiTranslate("lightdash:ui_stack_8069546e"),
                                            value: StackType.NORMAL,
                                        },
                                        {
                                            label: '100%',
                                            value: StackType.PERCENT,
                                        },
                                    ]}
                                />
                            </Group>
                        </Tooltip>
                    )}
                </Config.Section>
            </Config>

            <Config>
                <Config.Section>
                    <Config.Heading><ShuziBiText i18nKey="lightdash:ui_data_0dc15c5d" /></Config.Heading>
                    <RowLimitControls
                        rowLimit={rowLimit}
                        onRowLimitChange={setRowLimit}
                    />
                </Config.Section>
            </Config>
            {pivotDimensions && pivotDimensions.length > 0 && (
                <Config>
                    <Config.Section>
                        <Config.Heading><ShuziBiText i18nKey="lightdash:ui_column_limit_a0943b6c" /></Config.Heading>
                        <NumberInput
                            size="xs"
                            min={1}
                            max={200}
                            step={1}
                            allowDecimal={false}
                            clampBehavior="strict"
                            placeholder={shuziBiTranslate("lightdash:ui_no_limit_9ad329f1")}
                            value={columnLimit ?? ''}
                            onChange={handleColumnLimitChange}
                        />
                    </Config.Section>
                </Config>
            )}
        </Stack>
    );
};
