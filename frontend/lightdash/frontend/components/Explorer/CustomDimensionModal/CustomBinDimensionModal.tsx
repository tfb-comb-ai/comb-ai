// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    assertUnreachable,
    BinType,
    CustomDimensionType,
    DimensionType,
    getItemId,
    GroupValueMatchType,
    isCustomBinDimension,
    isCustomDimension,
    isDimension,
    snakeCaseName,
    type BinGroup,
    type BinRange,
    type CustomBinDimension,
    type Dimension,
    type GroupValueRule,
} from '@lightdash/common';
import {
    ActionIcon,
    Button,
    Flex,
    Group,
    Menu,
    Radio,
    Select,
    Stack,
    Text,
    TextInput,
    Tooltip,
} from '@mantine/core';
import { useForm, type UseFormReturnType } from '@mantine/form';
import {
    IconArrowsTransferDown,
    IconLayoutDashboard,
    IconX,
} from '@tabler/icons-react';
import { zod4Resolver as zodResolver } from 'mantine-form-zod-resolver';
import { useEffect, useMemo, useState, type FC } from 'react';
import { z } from 'zod';
import {
    explorerActions,
    selectCustomDimensions,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import useToaster from '../../../hooks/toaster/useToaster';
import MantineIcon from '../../common/MantineIcon';
import MantineModal from '../../common/MantineModal';
import { NumberInput } from '../../common/NumberInput';
import classes from './CustomBinDimensionModal.module.css';



const sanitizeId = (label: string, dimensionName: string) =>
    `${dimensionName}_${snakeCaseName(label)}`;

const MIN_OF_FIXED_NUMBER_BINS = 1;
const DEFAULT_CUSTOM_RANGE: BinRange[] = [
    { to: 0, from: undefined },
    { from: 1, to: undefined },
];

type FormGroupValueRule = GroupValueRule & { _id: string };
type FormBinGroup = Omit<BinGroup, 'values'> & {
    _id: string;
    values: FormGroupValueRule[];
};

const makeFormGroup = (group: BinGroup): FormBinGroup => ({
    ...group,
    _id: crypto.randomUUID(),
    values: group.values.map((v) => ({ ...v, _id: crypto.randomUUID() })),
});

const stripFormIds = (groups: FormBinGroup[]): BinGroup[] =>
    groups.map(({ _id, values, ...rest }) => ({
        ...rest,
        values: values.map(({ _id: _, ...v }) => v),
    }));

const createDefaultCustomGroups = (): FormBinGroup[] => [
    makeFormGroup({ name: 'Group 1', values: [] }),
];

const MATCH_TYPE_OPTIONS = [
    { value: GroupValueMatchType.EXACT, get label() { return shuziBiTranslate("lightdash:native_filters_operators_equals"); } },
    { value: GroupValueMatchType.STARTS_WITH, get label() { return shuziBiTranslate("lightdash:native_filters_operators_startsWith"); } },
    { value: GroupValueMatchType.ENDS_WITH, get label() { return shuziBiTranslate("lightdash:native_filters_operators_endsWith"); } },
    { value: GroupValueMatchType.INCLUDES, get label() { return shuziBiTranslate("lightdash:native_filters_operators_include"); } },
];

const createDefaultValueRule = (): FormGroupValueRule => ({
    _id: crypto.randomUUID(),
    matchType: GroupValueMatchType.EXACT,
    value: '',
});

const isStringBinType = (binType: BinType) => binType === BinType.CUSTOM_GROUP;

const buildCustomBinDimension = (
    base: { id: string; name: string; table: string; dimensionId: string },
    values: FormValues,
): CustomBinDimension => {
    const common = {
        ...base,
        type: CustomDimensionType.BIN as const,
    };
    switch (values.binType) {
        case BinType.FIXED_NUMBER:
            return {
                ...common,
                binType: BinType.FIXED_NUMBER,
                binNumber: values.binConfig.fixedNumber.binNumber,
            };
        case BinType.FIXED_WIDTH:
            return {
                ...common,
                binType: BinType.FIXED_WIDTH,
                binWidth: values.binConfig.fixedWidth.binWidth,
            };
        case BinType.CUSTOM_RANGE:
            return {
                ...common,
                binType: BinType.CUSTOM_RANGE,
                customRange: values.binConfig.customRange as BinRange[],
            };
        case BinType.CUSTOM_GROUP:
            return {
                ...common,
                binType: BinType.CUSTOM_GROUP,
                customGroups: stripFormIds(values.binConfig.customGroups),
            };
        default:
            return assertUnreachable(values.binType, `Unknown bin type`);
    }
};

type FormValues = {
    customDimensionLabel: string;
    binType: BinType;
    binConfig: {
        fixedNumber: { binNumber: number };
        fixedWidth: { binWidth: number };
        customRange: Array<{ from?: number; to?: number }>;
        customGroups: FormBinGroup[];
    };
};

const GroupValueRow: FC<{
    form: UseFormReturnType<FormValues>;
    groupIndex: number;
    valueIndex: number;
    onAddValueAfter: (groupIndex: number, valueIndex: number) => void;
}> = ({ form, groupIndex, valueIndex, onAddValueAfter }) => {
const shuziBiLocale = shuziBiUseLocale();

    const groups = form.values.binConfig.customGroups;

    return (
        <Flex gap="sm" align="center" ml="md">
            <Select
                size="xs"
                w={110}
                data={MATCH_TYPE_OPTIONS}
                allowDeselect={false}
                {...form.getInputProps(
                    `binConfig.customGroups.${groupIndex}.values.${valueIndex}.matchType`,
                )}
            />
            <TextInput
                flex={1}
                size="xs"
                placeholder={shuziBiTranslate("lightdash:ui_enter_a_value_c19b5122")}
                data-focus-id={`custom-group-${groupIndex}-value-${valueIndex}`}
                {...form.getInputProps(
                    `binConfig.customGroups.${groupIndex}.values.${valueIndex}.value`,
                )}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        onAddValueAfter(groupIndex, valueIndex);
                    }
                }}
            />
            {groups.length > 1 && (
                <Menu position="bottom-end">
                    <Menu.Target>
                        <ActionIcon
                            color="ldDark.4"
                            size="sm"
                            title={shuziBiTranslate("lightdash:ui_move_to_group_f5118481")}
                        >
                            <MantineIcon icon={IconArrowsTransferDown} />
                        </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                        <Menu.Label><ShuziBiText i18nKey="lightdash:ui_move_to_group_f5118481" /></Menu.Label>
                        {groups.map((targetGroup, targetIndex) =>
                            targetIndex !== groupIndex ? (
                                <Menu.Item
                                    key={targetGroup._id}
                                    onClick={() => {
                                        const movedValue =
                                            groups[groupIndex].values[
                                                valueIndex
                                            ];
                                        const newGroups = groups.map((g, i) => {
                                            if (i === groupIndex) {
                                                return {
                                                    ...g,
                                                    values: g.values.filter(
                                                        (_, j) =>
                                                            j !== valueIndex,
                                                    ),
                                                };
                                            }
                                            if (i === targetIndex) {
                                                return {
                                                    ...g,
                                                    values: [
                                                        ...g.values,
                                                        movedValue,
                                                    ],
                                                };
                                            }
                                            return g;
                                        });
                                        form.setFieldValue(
                                            'binConfig.customGroups',
                                            newGroups,
                                        );
                                    }}
                                >
                                    {targetGroup.name ||
                                        `Group ${targetIndex + 1}`}
                                </Menu.Item>
                            ) : null,
                        )}
                    </Menu.Dropdown>
                </Menu>
            )}
            <ActionIcon
                color="ldDark.6"
                size="sm"
                onClick={() => {
                    const newGroups = groups.map((g, i) =>
                        i === groupIndex
                            ? {
                                  ...g,
                                  values: g.values.filter(
                                      (_, j) => j !== valueIndex,
                                  ),
                              }
                            : g,
                    );
                    form.setFieldValue('binConfig.customGroups', newGroups);
                }}
            >
                <MantineIcon icon={IconX} />
            </ActionIcon>
        </Flex>
    );
};

const CustomGroupCard: FC<{
    form: UseFormReturnType<FormValues>;
    groupIndex: number;
    onAddValue: (groupIndex: number, afterValueIndex?: number) => void;
}> = ({ form, groupIndex, onAddValue }) => {
const shuziBiLocale = shuziBiUseLocale();

    const groups = form.values.binConfig.customGroups;
    const group = groups[groupIndex];

    return (
        <Stack className={classes.groupCard} gap="xs" p="sm">
            <Flex gap="sm" align="center">
                <TextInput
                    flex={1}
                    size="sm"
                    label={shuziBiTranslate("lightdash:ui_group_name_43a651b8")}
                    required
                    placeholder={shuziBiTranslate("lightdash:ui_e_g_north_america_c8da0d69")}
                    {...form.getInputProps(
                        `binConfig.customGroups.${groupIndex}.name`,
                    )}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            onAddValue(groupIndex);
                        }
                    }}
                />
                {groups.length > 1 && (
                    <ActionIcon
                        color="ldDark.6"
                        mt="xl"
                        onClick={() => {
                            const newGroups = [...groups];
                            newGroups.splice(groupIndex, 1);
                            form.setFieldValue(
                                'binConfig.customGroups',
                                newGroups,
                            );
                        }}
                    >
                        <MantineIcon icon={IconX} />
                    </ActionIcon>
                )}
            </Flex>

            {group.values.map((value, valueIndex) => (
                <GroupValueRow
                    key={value._id}
                    form={form}
                    groupIndex={groupIndex}
                    valueIndex={valueIndex}
                    onAddValueAfter={onAddValue}
                />
            ))}

            <Button
                variant="light"
                size="compact-xs"
                fw="400"
                ml="md"
                className={classes.addButton}
                onClick={() => onAddValue(groupIndex)}
            > <ShuziBiText i18nKey="lightdash:ui_add_a_value_85f954b9" /> </Button>
        </Stack>
    );
};

export const CustomBinDimensionModal: FC<{
    isEditing: boolean;
    item: Dimension | CustomBinDimension;
}> = ({ isEditing, item }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { showToastSuccess } = useToaster();
    const dispatch = useExplorerDispatch();
    const customDimensions = useExplorerSelector(selectCustomDimensions);

    const isStringDimension = useMemo(() => {
        if (isDimension(item)) {
            return item.type === DimensionType.STRING;
        }
        if (isCustomBinDimension(item)) {
            return isStringBinType(item.binType);
        }
        return false;
    }, [item, shuziBiLocale]);

    const toggleModal = () =>
        dispatch(explorerActions.toggleCustomDimensionModal());

    const formSchema = useMemo(
        () =>
            z
                .object({
                    customDimensionLabel: z.string().refine(
                        (label) => {
                            if (!label) return true;
                            if (!item) return true;
                            if (isEditing && label === item.name) return true;

                            const dimensionName = sanitizeId(
                                label,
                                isEditing && isCustomDimension(item)
                                    ? item.dimensionId
                                    : item.name,
                            );

                            if (
                                isEditing &&
                                isCustomDimension(item) &&
                                dimensionName === item.id
                            ) {
                                return true;
                            }

                            return !customDimensions?.some(
                                (customDimension) =>
                                    customDimension.id === dimensionName,
                            );
                        },
                        { message: shuziBiTranslate("lightdash:ui_dimension_with_this_label_already_exists_0c8aa850") },
                    ),
                    binType: z.enum(BinType),
                    binConfig: z.object({
                        fixedNumber: z.object({
                            binNumber: z.number().positive(),
                        }),
                        fixedWidth: z.object({
                            binWidth: z.number().positive(),
                        }),
                        customRange: z.array(
                            z
                                .object({
                                    from: z.coerce.number().optional(),
                                    to: z.coerce.number().optional(),
                                })
                                .transform((o) => ({ from: o.from, to: o.to })),
                        ),
                        customGroups: z.array(
                            z.object({
                                _id: z.string(),
                                name: z.string(),
                                values: z.array(
                                    z.object({
                                        _id: z.string(),
                                        matchType: z.enum(GroupValueMatchType),
                                        value: z.string(),
                                    }),
                                ),
                            }),
                        ),
                    }),
                })
                .superRefine((data, ctx) => {
                    if (data.binType === BinType.CUSTOM_GROUP) {
                        data.binConfig.customGroups.forEach(
                            (group, groupIndex) => {
                                if (group.name.trim().length === 0) {
                                    ctx.addIssue({
                                        code: 'too_small',
                                        minimum: 1,
                                        origin: 'string',
                                        inclusive: true,
                                        message: shuziBiTranslate("lightdash:ui_group_name_is_required_dac01bd8"),
                                        path: [
                                            'binConfig',
                                            'customGroups',
                                            groupIndex,
                                            'name',
                                        ],
                                    });
                                }
                                if (group.values.length === 0) {
                                    ctx.addIssue({
                                        code: 'too_small',
                                        minimum: 1,
                                        origin: 'array',
                                        inclusive: true,
                                        message:
                                            shuziBiTranslate("lightdash:ui_each_group_must_have_at_least_one_value_e86efa24"),
                                        path: [
                                            'binConfig',
                                            'customGroups',
                                            groupIndex,
                                            'values',
                                        ],
                                    });
                                }
                                group.values.forEach((value, valueIndex) => {
                                    if (value.value.trim().length === 0) {
                                        ctx.addIssue({
                                            code: 'too_small',
                                            minimum: 1,
                                            origin: 'string',
                                            inclusive: true,
                                            message: shuziBiTranslate("lightdash:ui_value_is_required_e0a04b55"),
                                            path: [
                                                'binConfig',
                                                'customGroups',
                                                groupIndex,
                                                'values',
                                                valueIndex,
                                                'value',
                                            ],
                                        });
                                    }
                                });
                            },
                        );
                    }
                }),
        [customDimensions, isEditing, item, shuziBiLocale],
    );
    const validate = useMemo(() => zodResolver(formSchema), [formSchema, shuziBiLocale]);

    const form = useForm<FormValues>({
        initialValues: {
            customDimensionLabel: '',
            binType: isStringDimension
                ? BinType.CUSTOM_GROUP
                : BinType.FIXED_NUMBER,
            binConfig: {
                fixedNumber: {
                    binNumber: MIN_OF_FIXED_NUMBER_BINS,
                },
                fixedWidth: {
                    binWidth: MIN_OF_FIXED_NUMBER_BINS,
                },
                customRange: DEFAULT_CUSTOM_RANGE,
                customGroups: createDefaultCustomGroups(),
            },
        },
        validate,
    });

    const { setFieldValue } = form;

    useEffect(() => {
        if (isEditing && isCustomDimension(item)) {
            setFieldValue('customDimensionLabel', item.name);
            setFieldValue('binType', item.binType);
            switch (item.binType) {
                case BinType.FIXED_NUMBER:
                    setFieldValue(
                        'binConfig.fixedNumber.binNumber',
                        item.binNumber,
                    );
                    break;
                case BinType.FIXED_WIDTH:
                    setFieldValue(
                        'binConfig.fixedWidth.binWidth',
                        item.binWidth,
                    );
                    break;
                case BinType.CUSTOM_RANGE:
                    setFieldValue(
                        'binConfig.customRange',
                        structuredClone(item.customRange),
                    );
                    break;
                case BinType.CUSTOM_GROUP:
                    setFieldValue(
                        'binConfig.customGroups',
                        item.customGroups.map(makeFormGroup),
                    );
                    break;
                default:
                    break;
            }
        }
    }, [setFieldValue, item, isEditing]);

    const handleOnSubmit = form.onSubmit((unparsedValues) => {



        const values = formSchema.parse(unparsedValues);

        if (item) {
            const sanitizedId = sanitizeId(
                values.customDimensionLabel,
                isEditing && isCustomDimension(item)
                    ? item.dimensionId
                    : item.name,
            );

            if (isEditing && isCustomDimension(item)) {
                const updatedDimension = buildCustomBinDimension(
                    {
                        id: item.id,
                        name: values.customDimensionLabel,
                        table: item.table,
                        dimensionId: item.dimensionId,
                    },
                    values,
                );
                const updatedDimensions = (customDimensions ?? []).map((dim) =>
                    dim.id === item.id ? updatedDimension : dim,
                );
                dispatch(
                    explorerActions.setCustomDimensions(updatedDimensions),
                );

                showToastSuccess({
                    title: shuziBiTranslate("lightdash:ui_custom_dimension_edited_successfully_6616c75b"),
                });
            } else {
                dispatch(
                    explorerActions.addCustomDimension(
                        buildCustomBinDimension(
                            {
                                id: sanitizedId,
                                name: values.customDimensionLabel,
                                table: item.table,
                                dimensionId: getItemId(item),
                            },
                            values,
                        ),
                    ),
                );

                showToastSuccess({
                    title: shuziBiTranslate("lightdash:ui_custom_dimension_added_successfully_dfd1a5c2"),
                });
            }
        }

        form.reset();
        toggleModal();
    });

    const baseDimensionLabel = useMemo(() => {
        if (item) {
            if (isEditing && isCustomDimension(item)) {

                return item.dimensionId;
            } else if (isDimension(item)) {
                return item.label;
            }
            return item.name;
        }
    }, [isEditing, item, shuziBiLocale]);

    const handleClose = () => {
        toggleModal();
        form.reset();
    };

    const [focusTarget, setFocusTarget] = useState<string | null>(null);

    useEffect(() => {
        if (focusTarget) {
            setFocusTarget(null);
            requestAnimationFrame(() => {
                const el = document.querySelector<HTMLInputElement>(
                    `[data-focus-id="${focusTarget}"]`,
                );
                el?.focus();
            });
        }
    }, [focusTarget]);

    const addValueToGroup = (groupIndex: number, afterValueIndex?: number) => {
        const groups = form.values.binConfig.customGroups;
        const insertAt =
            afterValueIndex !== undefined
                ? afterValueIndex + 1
                : groups[groupIndex].values.length;
        const newGroups = groups.map((g, i) =>
            i === groupIndex
                ? {
                      ...g,
                      values: [
                          ...g.values.slice(0, insertAt),
                          createDefaultValueRule(),
                          ...g.values.slice(insertAt),
                      ],
                  }
                : g,
        );
        form.setFieldValue('binConfig.customGroups', newGroups);
        setFocusTarget(`custom-group-${groupIndex}-value-${insertAt}`);
    };

    const hasEmptyGroups = useMemo(
        () =>
            form.values.binType === BinType.CUSTOM_GROUP &&
            form.values.binConfig.customGroups.some(
                (group) =>
                    group.values.length === 0 ||
                    group.values.some((v) => v.value.trim() === ''),
            ),
        [form.values.binType, form.values.binConfig.customGroups, shuziBiLocale],
    );

    return (
        <MantineModal
            size="lg"
            opened={true}
            onClose={handleClose}
            title={shuziBiTranslate("lightdash:template_278ff685523f", {v0: String((isEditing ? shuziBiTranslate("lightdash:ui_edit_21077124") : shuziBiTranslate("lightdash:ui_create_887ae5cd"))), v1: String(baseDimensionLabel)})}
            icon={IconLayoutDashboard}
            actions={
                <Tooltip
                    label={shuziBiTranslate("lightdash:ui_each_group_must_have_at_least_one_value_e86efa24")}
                    disabled={!hasEmptyGroups}
                >
                    <Button
                        type="submit"
                        form="custom-bin-dimension-form"
                        disabled={hasEmptyGroups}
                    >
                        {isEditing ? shuziBiTranslate("lightdash:ui_save_changes_08f3334a") : shuziBiTranslate("lightdash:ui_create_887ae5cd")}
                    </Button>
                </Tooltip>
            }
        >
            <form id="custom-bin-dimension-form" onSubmit={handleOnSubmit}>
                <Stack gap="md">
                    <TextInput
                        label={shuziBiTranslate("lightdash:ui_label_cf667fec")}
                        required
                        placeholder={shuziBiTranslate("lightdash:ui_enter_custom_dimension_label_c1753b8f")}
                        {...form.getInputProps('customDimensionLabel')}
                    />

                    {isStringDimension ? (
                        <Text size="sm" c="ldDark.6"> <ShuziBiText i18nKey="lightdash:ui_group_values_into_custom_categories_ungrouped_values_will_be_labeled_other_aeb4729a" /> </Text>
                    ) : (
                        <Radio.Group
                            label={shuziBiTranslate("lightdash:ui_bin_type_4e11dad4")}
                            withAsterisk
                            required
                            {...form.getInputProps('binType')}
                        >
                            <Group mt="md">
                                <Radio
                                    value={BinType.FIXED_NUMBER}
                                    label={shuziBiTranslate("lightdash:ui_fixed_number_of_bins_fffa9820")}
                                />
                                <Radio
                                    value={BinType.FIXED_WIDTH}
                                    label={shuziBiTranslate("lightdash:ui_fixed_width_5854721e")}
                                />
                                <Radio
                                    value={BinType.CUSTOM_RANGE}
                                    label={shuziBiTranslate("lightdash:ui_custom_range_b2cfc6cc")}
                                />
                            </Group>
                        </Radio.Group>
                    )}

                    {form.values.binType === BinType.FIXED_NUMBER && (
                        <NumberInput
                            w={100}
                            label={shuziBiTranslate("lightdash:ui_bin_number_a48bbdf6")}
                            required
                            min={MIN_OF_FIXED_NUMBER_BINS}
                            {...form.getInputProps(
                                'binConfig.fixedNumber.binNumber',
                            )}
                        />
                    )}

                    {form.values.binType === BinType.FIXED_WIDTH && (
                        <NumberInput
                            decimalScale="unlimited"
                            w={100}
                            label={shuziBiTranslate("lightdash:ui_bin_width_4fd40403")}
                            required
                            min={MIN_OF_FIXED_NUMBER_BINS}
                            {...form.getInputProps(
                                'binConfig.fixedWidth.binWidth',
                            )}
                        />
                    )}

                    {form.values.binType === BinType.CUSTOM_RANGE && (
                        <>
                            <Text fw={500}><ShuziBiText i18nKey="lightdash:ui_range_5246754d" /></Text>
                            {form.values.binConfig.customRange.map(
                                (range, index) => {
                                    const toProps = form.getInputProps(
                                        `binConfig.customRange.${index}.to`,
                                    );
                                    const fromProps = form.getInputProps(
                                        `binConfig.customRange.${index}.from`,
                                    );

                                    if (index === 0) {
                                        return (
                                            <Flex
                                                key={`custom-range.${index}`}
                                                gap="sm"
                                                align="center"
                                            >
                                                <Text
                                                    w={100}
                                                    c="ldDark.9"
                                                    fw="400"
                                                    size="xs"
                                                >
                                                    &lt;{toProps.value}{' '}
                                                </Text>

                                                <TextInput
                                                    w={100}
                                                    required
                                                    type="number"
                                                    size="xs"
                                                    {...toProps}
                                                />
                                            </Flex>
                                        );
                                    } else if (
                                        index ===
                                        form.values.binConfig.customRange
                                            .length -
                                            1
                                    ) {
                                        return (
                                            <Flex
                                                gap="sm"
                                                align="center"
                                                key={`custom-range.${index}`}
                                            >
                                                <Text
                                                    w={100}
                                                    c="ldDark.9"
                                                    fw="400"
                                                    size="xs"
                                                >
                                                    ≥{fromProps.value}{' '}
                                                </Text>

                                                <TextInput
                                                    w={100}
                                                    required
                                                    type="number"
                                                    size="xs"
                                                    {...fromProps}
                                                />
                                                <Text
                                                    c="ldDark.9"
                                                    fw="400"
                                                    size="xs"
                                                > <ShuziBiText i18nKey="lightdash:ui_and_above_226ef8cf" />{' '}
                                                </Text>
                                            </Flex>
                                        );
                                    } else {
                                        return (
                                            <Flex
                                                gap="sm"
                                                align="center"
                                                key={`custom-range.${index}`}
                                            >
                                                <Text
                                                    w={100}
                                                    c="ldDark.9"
                                                    fw="400"
                                                    size="xs"
                                                >
                                                    ≥{fromProps.value} <ShuziBiText i18nKey="lightdash:ui_and_4cbc1209" /> {toProps.value}
                                                </Text>

                                                <TextInput
                                                    w={100}
                                                    size="xs"
                                                    required
                                                    type="number"
                                                    {...fromProps}
                                                />
                                                <Text
                                                    c="ldDark.6"
                                                    fw="400"
                                                    size="xs"
                                                > <ShuziBiText i18nKey="lightdash:ui_to_d787d2c4" />{' '}
                                                </Text>

                                                <TextInput
                                                    w={100}
                                                    size="xs"
                                                    required
                                                    type="number"
                                                    {...toProps}
                                                />

                                                <ActionIcon
                                                    color="ldDark.6"
                                                    onClick={() => {
                                                        const newRange = [
                                                            ...form.values
                                                                .binConfig
                                                                .customRange,
                                                        ];
                                                        newRange.splice(
                                                            index,
                                                            1,
                                                        );
                                                        form.setFieldValue(
                                                            'binConfig.customRange',
                                                            newRange,
                                                        );
                                                    }}
                                                >
                                                    <MantineIcon icon={IconX} />
                                                </ActionIcon>
                                            </Flex>
                                        );
                                    }
                                },
                            )}

                            <Button
                                variant="light"
                                size="compact-xs"
                                fw="400"
                                className={classes.addButton}
                                onClick={() => {

                                    const newRange = [
                                        ...form.values.binConfig.customRange,
                                    ];
                                    newRange.splice(newRange.length - 1, 0, {
                                        from: 0,
                                        to: 0,
                                    });

                                    form.setFieldValue(
                                        'binConfig.customRange',
                                        newRange,
                                    );
                                }}
                            > <ShuziBiText i18nKey="lightdash:ui_add_a_range_0b0956c4" /> </Button>
                        </>
                    )}

                    {form.values.binType === BinType.CUSTOM_GROUP && (
                        <>
                            <Text fw={500}><ShuziBiText i18nKey="lightdash:ui_groups_f7c13c46" /></Text>
                            {form.values.binConfig.customGroups.map(
                                (group, groupIndex) => (
                                    <CustomGroupCard
                                        key={group._id}
                                        form={form}
                                        groupIndex={groupIndex}
                                        onAddValue={addValueToGroup}
                                    />
                                ),
                            )}

                            <Button
                                variant="light"
                                size="compact-xs"
                                fw="400"
                                className={classes.addButton}
                                onClick={() => {
                                    form.setFieldValue(
                                        'binConfig.customGroups',
                                        [
                                            ...form.values.binConfig
                                                .customGroups,
                                            makeFormGroup({
                                                name: '',
                                                values: [],
                                            }),
                                        ],
                                    );
                                }}
                            > <ShuziBiText i18nKey="lightdash:ui_add_a_group_f54e4848" /> </Button>

                            <Text size="xs" c="ldDark.6"> <ShuziBiText i18nKey="lightdash:ui_values_not_assigned_to_any_group_will_be_labeled_other_fff0d587" /> </Text>
                        </>
                    )}
                </Stack>
            </form>
        </MantineModal>
    );
};
