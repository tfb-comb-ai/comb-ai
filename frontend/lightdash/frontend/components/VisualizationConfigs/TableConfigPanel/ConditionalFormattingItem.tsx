// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, biTranslateSource as shuziBiTranslateSource, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    assertUnreachable,
    ConditionalFormattingColorApplyTo,
    ConditionalFormattingComparisonType,
    ConditionalFormattingConfigType,
    createConditionalFormattingConfigWithColorRange,
    createConditionalFormattingConfigWithSingleColor,
    createConditionalFormattingRuleWithCompareTarget,
    createConditionalFormattingRuleWithCompareTargetValues,
    createConditionalFormattingRuleWithValues,
    getConditionalFormattingConfigType,
    getItemId,
    getItemLabelWithoutTableName,
    isConditionalFormattingConfigWithColorRange,
    isConditionalFormattingConfigWithSingleColor,
    isBooleanItem,
    isConditionalFormattingWithCompareTarget,
    isConditionalFormattingWithValues,
    isNumericItem,
    isStringDimension,
    type ConditionalFormattingColorRange,
    type ConditionalFormattingConfig,
    type ConditionalFormattingConfigWithColorRange,
    type ConditionalFormattingTextStyle,
    type ConditionalFormattingWithFilterOperator,
    type FilterableItem,
    type FilterOperator,
} from '@lightdash/common';
import {
    Accordion,
    ActionIcon,
    Button,
    Flex,
    Group,
    SegmentedControl,
    Stack,
    Tooltip,
} from '@mantine/core';
import {
    IconBold,
    IconItalic,
    IconPlus,
    IconUnderline,
} from '@tabler/icons-react';
import { produce } from 'immer';
import { useCallback, useMemo, useState, type FC } from 'react';
import FieldSelect from '../../common/FieldSelect';
import { filterOperatorLabel } from '../../common/Filters/FilterInputs/constants';
import FiltersProvider from '../../common/Filters/FiltersProvider';
import MantineIcon from '../../common/MantineIcon';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import ColorSelector from '../ColorSelector';
import { AccordionControl } from '../common/AccordionControl';
import { Config } from '../common/Config';
import classes from './ConditionalFormattingItem.module.css';
import ConditionalFormattingItemColorRange from './ConditionalFormattingItemColorRange';
import ConditionalFormattingRule from './ConditionalFormattingRule';

type Props = {
    isOpen: boolean;
    colorPalette: string[];
    index: number;
    fields: FilterableItem[];
    value: ConditionalFormattingConfig;
    onChange: (newConfig: ConditionalFormattingConfig) => void;
    onRemove: () => void;
    addNewItem: (value: string) => void;
    removeItem: (value: string) => void;
};

const ConditionalFormattingRuleLabels = {
    [ConditionalFormattingConfigType.Single]: 'Single',
    [ConditionalFormattingConfigType.Range]: 'Range',
};

const TEXT_STYLE_TOGGLES: {
    key: keyof ConditionalFormattingTextStyle;
    label: string;
    icon: typeof IconBold;
}[] = [
    { key: 'bold', get label() { return shuziBiTranslate("lightdash:ui_bold_d045425d"); }, icon: IconBold },
    { key: 'italic', get label() { return shuziBiTranslate("lightdash:ui_italic_3714fe26"); }, icon: IconItalic },
    { key: 'underline', get label() { return shuziBiTranslate("lightdash:ui_underline_4f2f8c44"); }, icon: IconUnderline },
];

export const ConditionalFormattingItem: FC<Props> = ({
    colorPalette,
    index: configIndex,
    fields,
    isOpen,
    value,
    onChange,
    onRemove,
    addNewItem,
    removeItem,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [config, setConfig] = useState<ConditionalFormattingConfig>(value);
    const [openConditions, setOpenConditions] = useState<string[]>(() =>
        isConditionalFormattingConfigWithSingleColor(value)
            ? value.rules.map((_, i) => `${i}`)
            : [],
    );
    const { itemsMap } = useVisualizationContext();

    const field = useMemo(
        () => fields.find((f) => getItemId(f) === config?.target?.fieldId),
        [fields, config, shuziBiLocale],
    );

    const handleRemove = useCallback(() => {
        onRemove();
    }, [onRemove, shuziBiLocale]);

    const handleChange = useCallback(
        (newConfig: ConditionalFormattingConfig) => {
            setConfig(newConfig);
            onChange(newConfig);
        },
        [onChange, shuziBiLocale],
    );

    const handleChangeField = useCallback(
        (newField: FilterableItem | undefined) => {
            handleChange(
                produce(config, (draft) => {
                    const currentField = draft.target?.fieldId
                        ? itemsMap?.[draft.target?.fieldId]
                        : undefined;


                    const getTypeFamily = (
                        f: typeof newField | typeof currentField,
                    ) => {
                        if (isNumericItem(f)) return 'numeric';
                        if (isStringDimension(f)) return 'string';
                        if (isBooleanItem(f)) return 'boolean';
                        return undefined;
                    };
                    const currentFamily =
                        getTypeFamily(currentField) ?? 'numeric';
                    const shouldReset =
                        currentFamily !== getTypeFamily(newField);

                    if (shouldReset && newField) {

                        return createConditionalFormattingConfigWithSingleColor(
                            colorPalette[0],
                            { fieldId: getItemId(newField) },
                        );
                    } else if (newField) {

                        draft.target = { fieldId: getItemId(newField) };

                        if (
                            isConditionalFormattingConfigWithSingleColor(draft)
                        ) {
                            draft.rules = draft.rules.map((rule) => {


                                if (
                                    isConditionalFormattingWithCompareTarget(
                                        rule,
                                    )
                                ) {
                                    if (
                                        getItemId(newField) ===
                                        rule.compareTarget?.fieldId
                                    ) {
                                        return {
                                            ...rule,
                                            compareTarget: null,
                                        };
                                    }
                                }

                                return rule;
                            });
                        }
                    } else {

                        return createConditionalFormattingConfigWithSingleColor(
                            colorPalette[0],
                        );
                    }
                }),
            );
        },
        [handleChange, config, colorPalette, itemsMap, shuziBiLocale],
    );

    const handleConfigTypeChange = useCallback(
        (newConfigType: ConditionalFormattingConfigType) => {
            switch (newConfigType) {
                case ConditionalFormattingConfigType.Single:
                    return handleChange(
                        createConditionalFormattingConfigWithSingleColor(
                            colorPalette[0],
                            config.target,
                        ),
                    );
                case ConditionalFormattingConfigType.Range:
                    return handleChange(
                        createConditionalFormattingConfigWithColorRange(
                            colorPalette[0],
                            config.target,
                        ),
                    );
                default:
                    return assertUnreachable(
                        newConfigType,
                        'Unknown config type',
                    );
            }
        },
        [handleChange, config, colorPalette, shuziBiLocale],
    );

    const handleAddRule = useCallback(() => {
        if (isConditionalFormattingConfigWithSingleColor(config)) {
            const newIndex = config.rules.length;
            handleChange(
                produce(config, (draft) => {
                    draft.rules.push(
                        createConditionalFormattingRuleWithValues(),
                    );
                }),
            );
            setOpenConditions((prev) => [...prev, `${newIndex}`]);
        }
    }, [handleChange, config, shuziBiLocale]);

    const handleRemoveRule = useCallback(
        (index: number) => {
            if (isConditionalFormattingConfigWithSingleColor(config)) {
                handleChange(
                    produce(config, (draft) => {
                        draft.rules.splice(index, 1);
                    }),
                );
                setOpenConditions((prev) =>
                    prev
                        .filter((v) => v !== `${index}`)
                        .map((v) => {
                            const i = Number(v);
                            return i > index ? `${i - 1}` : v;
                        }),
                );
            }
        },
        [handleChange, config, shuziBiLocale],
    );

    const handleChangeRuleOperator = useCallback(
        (index: number, newOperator: FilterOperator) => {
            if (isConditionalFormattingConfigWithSingleColor(config)) {
                handleChange(
                    produce(config, (draft) => {
                        draft.rules[index] = {
                            ...draft.rules[index],
                            operator: newOperator,
                        };
                    }),
                );
            }
        },
        [handleChange, config, shuziBiLocale],
    );

    const handleChangeRuleComparisonType = useCallback(
        (
            index: number,
            comparisonType: ConditionalFormattingComparisonType,
        ) => {
            if (isConditionalFormattingConfigWithSingleColor(config)) {
                handleChange(
                    produce(config, (draft) => {
                        switch (comparisonType) {
                            case ConditionalFormattingComparisonType.VALUES:
                                draft.rules[index] =
                                    createConditionalFormattingRuleWithValues();
                                break;
                            case ConditionalFormattingComparisonType.TARGET_FIELD:
                                draft.rules[index] =
                                    createConditionalFormattingRuleWithCompareTarget();
                                break;
                            case ConditionalFormattingComparisonType.TARGET_TO_VALUES:
                                draft.rules[index] =
                                    createConditionalFormattingRuleWithCompareTargetValues();
                                break;
                            default:
                                assertUnreachable(
                                    comparisonType,
                                    'Unknown comparison type',
                                );
                        }
                    }),
                );
            }
        },
        [handleChange, config, shuziBiLocale],
    );

    const handleChangeRule = useCallback(
        (index: number, newRule: ConditionalFormattingWithFilterOperator) => {
            if (isConditionalFormattingConfigWithSingleColor(config)) {
                handleChange(
                    produce(config, (draft) => {
                        draft.rules[index] = newRule;
                    }),
                );
            }
        },
        [config, handleChange, shuziBiLocale],
    );

    const handleChangeSingleColor = useCallback(
        (newColor: string) => {
            if (isConditionalFormattingConfigWithSingleColor(config)) {
                handleChange(
                    produce(config, (draft) => {
                        draft.color = newColor;
                    }),
                );
            }
        },
        [handleChange, config, shuziBiLocale],
    );

    const handleChangeColorRangeColor = useCallback(
        (newColor: Partial<ConditionalFormattingColorRange>) => {
            if (isConditionalFormattingConfigWithColorRange(config)) {
                handleChange(
                    produce(config, (draft) => {
                        draft.color = {
                            ...draft.color,
                            ...newColor,
                        };
                    }),
                );
            }
        },
        [handleChange, config, shuziBiLocale],
    );

    const handleChangeColorRangeRule = useCallback(
        (
            newRule: Partial<ConditionalFormattingConfigWithColorRange['rule']>,
        ) => {
            if (isConditionalFormattingConfigWithColorRange(config)) {
                handleChange(
                    produce(config, (draft) => {
                        draft.rule = {
                            ...draft.rule,
                            ...newRule,
                        };
                    }),
                );
            }
        },
        [handleChange, config, shuziBiLocale],
    );

    const handleChangeApplyTo = useCallback(
        (newApplyTo: ConditionalFormattingColorApplyTo) => {
            handleChange(
                produce(config, (draft) => {
                    draft.applyTo = newApplyTo;
                }),
            );
        },
        [handleChange, config, shuziBiLocale],
    );

    const handleToggleTextStyle = useCallback(
        (key: keyof ConditionalFormattingTextStyle) => {
            handleChange(
                produce(config, (draft) => {
                    const current = draft.textStyle ?? {};
                    draft.textStyle = { ...current, [key]: !current[key] };
                }),
            );
        },
        [handleChange, config, shuziBiLocale],
    );

    const controlLabel = `Rule ${configIndex}`;
    const accordionValue = `${configIndex}`;

    const description = useMemo(() => {
        if (!field) return 'No condition set';

        if (isConditionalFormattingConfigWithColorRange(config)) {
            const min =
                config.rule.min === 'auto' ? 'min. in table' : config.rule.min;
            const max =
                config.rule.max === 'auto' ? 'max. in table' : config.rule.max;
            return `Range ${min} – ${max}`;
        }

        if (
            isConditionalFormattingConfigWithSingleColor(config) &&
            config.rules.length > 0
        ) {
            const firstRule = config.rules[0];
            const operator =
                shuziBiTranslateSource(filterOperatorLabel[firstRule.operator]) ?? firstRule.operator;
            const values = isConditionalFormattingWithValues(firstRule)
                ? (firstRule.values ?? []).join(', ')
                : '';
            const ruleStr = values ? `${operator} ${values}` : operator;
            const extraCount = config.rules.length - 1;
            const extra =
                extraCount > 0
                    ? ` +${extraCount} ${extraCount === 1 ? 'rule' : 'rules'}`
                    : '';
            return `${ruleStr}${extra}`;
        }

        return 'No condition set';
    }, [config, field, shuziBiLocale]);

    const onControlClick = useCallback(
        () =>
            isOpen ? removeItem(accordionValue) : addNewItem(accordionValue),
        [isOpen, removeItem, addNewItem, accordionValue, shuziBiLocale],
    );

    const colorSelected = isConditionalFormattingConfigWithSingleColor(config)
        ? { color: config.color }
        : { color: config.color.start, secondaryColor: config.color.end };
    return (
        <Accordion.Item value={accordionValue} className={classes.ruleItem}>
            <AccordionControl
                label={
                    field ? getItemLabelWithoutTableName(field) : controlLabel
                }
                description={description}
                extraControlElements={
                    <ColorSelector {...colorSelected} swatches={colorPalette} />
                }
                onControlClick={onControlClick}
                onRemove={handleRemove}
            />
            <Accordion.Panel className={classes.rulePanel}>
                <Stack gap="xs">
                    <FiltersProvider>
                        <FieldSelect
                            label={<Config.Label><ShuziBiText i18nKey="lightdash:ui_select_field_10a4b0ef" /></Config.Label>}
                            clearable
                            size="xs"
                            item={field}
                            items={fields}
                            onChange={handleChangeField}
                            hasGrouping
                        />

                        <Stack gap={4}>
                            <Config.Label><ShuziBiText i18nKey="lightdash:ui_color_mode_dec20821" /></Config.Label>
                            <SegmentedControl
                                fullWidth
                                data={[
                                    {
                                        value: ConditionalFormattingConfigType.Single,
                                        label: ConditionalFormattingRuleLabels[
                                            ConditionalFormattingConfigType
                                                .Single
                                        ],
                                    },
                                    {
                                        value: ConditionalFormattingConfigType.Range,
                                        label: ConditionalFormattingRuleLabels[
                                            ConditionalFormattingConfigType
                                                .Range
                                        ],
                                        disabled:
                                            field && !isNumericItem(field),
                                    },
                                ]}
                                value={getConditionalFormattingConfigType(
                                    config,
                                )}
                                onChange={(value) => {
                                    handleConfigTypeChange(
                                        value as ConditionalFormattingConfigType,
                                    );
                                }}
                            />
                        </Stack>

                        {isConditionalFormattingConfigWithSingleColor(
                            config,
                        ) ? (
                            <Group gap="xs">
                                <Config.Label><ShuziBiText i18nKey="lightdash:ui_color_a79767ed" /></Config.Label>
                                <ColorSelector
                                    color={config.color}
                                    swatches={colorPalette}
                                    onColorChange={handleChangeSingleColor}
                                />
                            </Group>
                        ) : null}

                        <Group gap="xs">
                            <Config.Label><ShuziBiText i18nKey="lightdash:ui_apply_to_83b93371" /></Config.Label>

                            <SegmentedControl
                                data={[
                                    {
                                        value: ConditionalFormattingColorApplyTo.CELL,
                                        label: shuziBiTranslate("lightdash:ui_cell_6bb528dc"),
                                    },
                                    {
                                        value: ConditionalFormattingColorApplyTo.TEXT,
                                        label: shuziBiTranslate("lightdash:ui_text_9bb908f9"),
                                    },



                                    ...(isConditionalFormattingConfigWithSingleColor(
                                        config,
                                    )
                                        ? [
                                              {
                                                  value: ConditionalFormattingColorApplyTo.ROW,
                                                  label: shuziBiTranslate("lightdash:ui_row_bc7db03b"),
                                              },
                                          ]
                                        : []),
                                ]}
                                value={
                                    config.applyTo ??
                                    ConditionalFormattingColorApplyTo.CELL
                                }
                                onChange={(value) =>
                                    handleChangeApplyTo(
                                        value as ConditionalFormattingColorApplyTo,
                                    )
                                }
                            />
                        </Group>

                        <Group gap="xs">
                            <Config.Label><ShuziBiText i18nKey="lightdash:ui_text_style_d020bef3" /></Config.Label>
                            <ActionIcon.Group>
                                {TEXT_STYLE_TOGGLES.map(
                                    ({ key, label, icon }) => (
                                        <Tooltip key={key} label={label}>
                                            <ActionIcon
                                                variant={
                                                    config.textStyle?.[key]
                                                        ? 'filled'
                                                        : 'default'
                                                }
                                                aria-label={label}
                                                onClick={() =>
                                                    handleToggleTextStyle(key)
                                                }
                                            >
                                                <MantineIcon
                                                    icon={icon}
                                                    size="sm"
                                                />
                                            </ActionIcon>
                                        </Tooltip>
                                    ),
                                )}
                            </ActionIcon.Group>
                        </Group>

                        {isConditionalFormattingConfigWithSingleColor(
                            config,
                        ) ? (
                            <>
                                <Flex justify="space-between">
                                    <Config.Label><ShuziBiText i18nKey="lightdash:ui_conditions_bb3b0a79" /></Config.Label>
                                    <Button
                                        size="compact-xs"
                                        variant="subtle"
                                        disabled={!field}
                                        title={
                                            !field
                                                ? 'Select a field first'
                                                : undefined
                                        }
                                        leftSection={
                                            <MantineIcon
                                                icon={IconPlus}
                                                size="sm"
                                            />
                                        }
                                        onClick={handleAddRule}
                                    > <ShuziBiText i18nKey="lightdash:ui_add_c5573507" /> </Button>
                                </Flex>
                                <Accordion
                                    multiple
                                    chevronPosition="right"
                                    variant="contained"
                                    className={classes.conditionsGroup}
                                    value={field ? openConditions : []}
                                    onChange={setOpenConditions}
                                >
                                    {config.rules.map((rule, ruleIndex) => (
                                        <ConditionalFormattingRule
                                            key={ruleIndex}
                                            accordionValue={`${ruleIndex}`}
                                            hasRemove={config.rules.length > 1}
                                            disabled={!field}
                                            ruleIndex={ruleIndex}
                                            rule={rule}
                                            field={field}
                                            fields={fields}
                                            onChangeRule={(newRule) =>
                                                handleChangeRule(
                                                    ruleIndex,
                                                    newRule,
                                                )
                                            }
                                            onChangeRuleOperator={(
                                                newOperator,
                                            ) =>
                                                handleChangeRuleOperator(
                                                    ruleIndex,
                                                    newOperator,
                                                )
                                            }
                                            onChangeRuleComparisonType={(
                                                newComparisonType,
                                            ) =>
                                                handleChangeRuleComparisonType(
                                                    ruleIndex,
                                                    newComparisonType,
                                                )
                                            }
                                            onRemoveRule={() =>
                                                handleRemoveRule(ruleIndex)
                                            }
                                        />
                                    ))}
                                </Accordion>
                            </>
                        ) : isConditionalFormattingConfigWithColorRange(
                              config,
                          ) ? (
                            <ConditionalFormattingItemColorRange
                                config={config}
                                field={field}
                                colorPalette={colorPalette}
                                onChangeColorRange={handleChangeColorRangeColor}
                                onChangeMinMax={handleChangeColorRangeRule}
                            />
                        ) : (
                            assertUnreachable(config, 'Unknown config type')
                        )}
                    </FiltersProvider>
                </Stack>
            </Accordion.Panel>
        </Accordion.Item>
    );
};
