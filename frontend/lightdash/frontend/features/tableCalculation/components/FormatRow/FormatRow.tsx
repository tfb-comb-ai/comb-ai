// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, biTranslateSource as shuziBiTranslateSource, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    applyCustomFormat,
    Compact,
    assertUnreachable,
    CompactConfigMap,
    convertCustomFormatToFormatExpression,
    currencies,
    CustomFormatType,
    findCompactConfig,
    formatDate,
    formatTimestamp,
    formatValueWithExpression,
    getCompactOptionsForFormatType,
    NumberSeparator,
    TableCalculationType,
    type CustomFormat,
} from '@lightdash/common';
import {
    ActionIcon,
    Anchor,
    Box,
    Button,
    Group,
    Menu,
    Select,
    Stack,
    Text,
    TextInput,
    Tooltip,
    type ComboboxItem,
} from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';
import {
    Icon123,
    IconAbc,
    IconArrowRight,
    IconCalendar,
    IconChevronDown,
    IconClockHour4,
    IconExternalLink,
    IconToggleLeft,
} from '@tabler/icons-react';
import { useMemo, type FC } from 'react';
import { type ValueOf } from 'type-fest';
import MantineIcon from '../../../../components/common/MantineIcon';
import { NumberInput } from '../../../../components/common/NumberInput';
import { optionalNumber } from '../../../../utils/numberInputUtils';
import classes from './FormatRow.module.css';

type Props = {
    format: CustomFormat;
    setFormatFieldValue: (
        path: keyof CustomFormat,
        value: ValueOf<CustomFormat>,
    ) => void;
    formatInputProps: (
        path: keyof CustomFormat,
    ) => ReturnType<UseFormReturnType<CustomFormat>['getInputProps']>;
    dataType: TableCalculationType;
    onDataTypeChange: (value: TableCalculationType) => void;
};

type NumericPill =
    | CustomFormatType.DEFAULT
    | CustomFormatType.NUMBER
    | CustomFormatType.CURRENCY
    | CustomFormatType.PERCENT
    | 'bytes'
    | CustomFormatType.CUSTOM;

type DatePill = CustomFormatType.DEFAULT | CustomFormatType.CUSTOM;

const NUMERIC_SAMPLE = 1234.5678;

const dataTypeMeta = {
    [TableCalculationType.NUMBER]: { get label() { return shuziBiTranslate("lightdash:ui_number_913c1a62"); }, icon: Icon123 },
    [TableCalculationType.STRING]: { get label() { return shuziBiTranslate("lightdash:ui_string_9912b79f"); }, icon: IconAbc },
    [TableCalculationType.DATE]: { get label() { return shuziBiTranslate("lightdash:ui_date_0aac9844"); }, icon: IconCalendar },
    [TableCalculationType.TIMESTAMP]: {
        get label() { return shuziBiTranslate("lightdash:ui_timestamp_2727649d"); },
        icon: IconClockHour4,
    },
    [TableCalculationType.BOOLEAN]: {
        get label() { return shuziBiTranslate("lightdash:ui_boolean_4538b1f4"); },
        icon: IconToggleLeft,
    },
} as const satisfies Record<
    TableCalculationType,
    { label: string; icon: typeof Icon123 }
>;

const numericPills: { value: NumericPill; label: string }[] = [
    { value: CustomFormatType.DEFAULT, get label() { return shuziBiTranslate("lightdash:ui_plain_d8e14dcb"); } },
    { value: CustomFormatType.NUMBER, get label() { return shuziBiTranslate("lightdash:ui_number_913c1a62"); } },
    { value: CustomFormatType.CURRENCY, get label() { return shuziBiTranslate("lightdash:ui_currency_9020ea69"); } },
    { value: CustomFormatType.PERCENT, get label() { return shuziBiTranslate("lightdash:ui_percent_ae0bb9a5"); } },
    { value: 'bytes', get label() { return shuziBiTranslate("lightdash:ui_bytes_70586cca"); } },
    { value: CustomFormatType.CUSTOM, get label() { return shuziBiTranslate("lightdash:ui_custom_f22813ad"); } },
];

const datePills: { value: DatePill; label: string }[] = [
    { value: CustomFormatType.DEFAULT, get label() { return shuziBiTranslate("lightdash:native_filters_summary_default"); } },
    { value: CustomFormatType.CUSTOM, get label() { return shuziBiTranslate("lightdash:ui_custom_f22813ad"); } },
];

const separatorOptions: ComboboxItem[] = [
    { value: NumberSeparator.DEFAULT, get label() { return shuziBiTranslate("lightdash:ui_default_separator_2f7109c0"); } },
    { value: NumberSeparator.COMMA_PERIOD, label: '100,000.00' },
    { value: NumberSeparator.SPACE_PERIOD, label: '100 000.00' },
    { value: NumberSeparator.PERIOD_COMMA, label: '100.000,00' },
    { value: NumberSeparator.NO_SEPARATOR_PERIOD, label: '100000.00' },
    { value: NumberSeparator.APOSTROPHE_PERIOD, label: "100'000.00" },
];

const bytesUnitOptions: { value: 'si' | 'iec'; label: string }[] = [
    { value: 'si', get label() { return shuziBiTranslate("lightdash:ui_si_kb_mb_gb_ce69c572"); } },
    { value: 'iec', get label() { return shuziBiTranslate("lightdash:ui_iec_kib_mib_gib_9285c115"); } },
];

const currencyOptions: ComboboxItem[] = currencies.map((c) => {
    const formatter = Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: c,
    });
    return {
        value: c,
        label: `${c} (${formatter.format(1234.56).replace(/ /, ' ')})`,
    };
});

const DATE_FORMATS = [
    'dd/mm/yyyy',
    'mm-dd-yyyy',
    'd mmm yyyy',
    'mmmm d, yyyy',
    'yyyy-mm-dd',
    'ddd, MMM d, yyyy',
];

const TIMESTAMP_FORMATS = [
    'yyyy-mm-dd HH:mm:ss',
    'dd/mm/yyyy HH:mm',
    'mmmm d, yyyy h:mm AM/PM',
    'ddd, MMM d, yyyy HH:mm',
    'HH:mm:ss',
    'h:mm:ss AM/PM',
];

const isDateLike = (dataType: TableCalculationType) =>
    dataType === TableCalculationType.DATE ||
    dataType === TableCalculationType.TIMESTAMP;

const getNumericPillValue = (formatType: CustomFormatType): NumericPill => {
    if (
        formatType === CustomFormatType.BYTES_SI ||
        formatType === CustomFormatType.BYTES_IEC
    ) {
        return 'bytes';
    }
    switch (formatType) {
        case CustomFormatType.DEFAULT:
        case CustomFormatType.NUMBER:
        case CustomFormatType.CURRENCY:
        case CustomFormatType.PERCENT:
        case CustomFormatType.CUSTOM:
            return formatType;


        case CustomFormatType.ID:
        case CustomFormatType.DATE:
        case CustomFormatType.TIMESTAMP:
            return CustomFormatType.DEFAULT;
        default:
            return assertUnreachable(formatType, 'Unknown format type');
    }
};

const getDatePillValue = (
    formatType: CustomFormatType,
    dataType: TableCalculationType,
): DatePill => {
    const matchesType =
        (dataType === TableCalculationType.DATE &&
            formatType === CustomFormatType.DATE) ||
        (dataType === TableCalculationType.TIMESTAMP &&
            formatType === CustomFormatType.TIMESTAMP) ||
        formatType === CustomFormatType.CUSTOM;
    return matchesType ? CustomFormatType.CUSTOM : CustomFormatType.DEFAULT;
};

const getPreviewValue = (
    format: CustomFormat,
    dataType: TableCalculationType,
): string | null => {
    try {
        if (dataType === TableCalculationType.BOOLEAN) {
            return 'true';
        }
        if (dataType === TableCalculationType.STRING) {
            return 'Sample text';
        }
        if (isDateLike(dataType)) {
            const sample = new Date();
            if (
                format.type === CustomFormatType.CUSTOM &&
                format.custom &&
                format.custom.trim().length > 0
            ) {
                return formatValueWithExpression(format.custom, sample);
            }



            return dataType === TableCalculationType.TIMESTAMP
                ? formatTimestamp(sample)
                : formatDate(sample);
        }

        if (
            format.compact === Compact.AUTO &&
            (format.type === CustomFormatType.NUMBER ||
                format.type === CustomFormatType.CURRENCY)
        ) {
            return applyCustomFormat(NUMERIC_SAMPLE, format);
        }

        const expression = convertCustomFormatToFormatExpression(format);
        if (!expression) {

            return new Intl.NumberFormat(undefined, {
                maximumFractionDigits: 12,
            }).format(NUMERIC_SAMPLE);
        }
        return formatValueWithExpression(expression, NUMERIC_SAMPLE);
    } catch {
        return 'Invalid format';
    }
};

const renderDataTypeOption = ({ option }: { option: ComboboxItem }) => {
    const meta = dataTypeMeta[option.value as TableCalculationType];
    return (
        <Group gap="xs" wrap="nowrap">
            <MantineIcon icon={meta.icon} size="sm" />
            <Text size="sm" fw={500}>
                {meta.label}
            </Text>
        </Group>
    );
};

export const FormatRow: FC<Props> = ({
    format,
    setFormatFieldValue,
    formatInputProps,
    dataType,
    onDataTypeChange,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const dataTypeOptions = useMemo(
        () =>
            (Object.keys(dataTypeMeta) as TableCalculationType[]).map(
                (value) => ({
                    value,
                    label: dataTypeMeta[value].label,
                }),
            ),
        [shuziBiLocale],
    );

    const selectedDataTypeMeta = dataTypeMeta[dataType];

    const isBytes =
        format.type === CustomFormatType.BYTES_SI ||
        format.type === CustomFormatType.BYTES_IEC;

    const numericPill = useMemo(
        () => getNumericPillValue(format.type),
        [format.type, shuziBiLocale],
    );

    const datePill = useMemo(
        () => getDatePillValue(format.type, dataType),
        [format.type, dataType, shuziBiLocale],
    );

    const previewValue = useMemo(
        () => getPreviewValue(format, dataType),
        [format, dataType, shuziBiLocale],
    );

    const compactValidValue = useMemo(() => {
        if (!format.compact) return null;
        const allowed = getCompactOptionsForFormatType(format.type);
        const config = findCompactConfig(format.compact);
        return config && allowed.includes(config.compact)
            ? format.compact
            : null;
    }, [format.compact, format.type, shuziBiLocale]);

    const compactSelectData = useMemo(
        () =>
            getCompactOptionsForFormatType(format.type).map((c) => ({
                value: c,
                label: shuziBiTranslateSource(CompactConfigMap[c].label),
            })),
        [format.type, shuziBiLocale],
    );

    const handleNumericPillChange = (next: NumericPill) => {


        setFormatFieldValue('compact', undefined);

        if (next === 'bytes') {

            setFormatFieldValue('type', CustomFormatType.BYTES_SI);
            setFormatFieldValue('custom', undefined);
            return;
        }

        setFormatFieldValue('type', next);

        if (next !== CustomFormatType.CUSTOM) {
            setFormatFieldValue('custom', undefined);
        }
        if (
            next !== CustomFormatType.NUMBER &&
            next !== CustomFormatType.CURRENCY &&
            next !== CustomFormatType.PERCENT
        ) {

            setFormatFieldValue('round', undefined);
            setFormatFieldValue('separator', NumberSeparator.DEFAULT);
            setFormatFieldValue('prefix', undefined);
            setFormatFieldValue('suffix', undefined);
        }
        if (next !== CustomFormatType.CURRENCY) {
            setFormatFieldValue('currency', undefined);
        }
    };

    const handleDatePillChange = (next: DatePill) => {
        if (next === CustomFormatType.DEFAULT) {
            setFormatFieldValue('type', CustomFormatType.DEFAULT);
            setFormatFieldValue('custom', undefined);
        } else {
            setFormatFieldValue('type', CustomFormatType.CUSTOM);
        }
    };

    const handleBytesUnitChange = (value: 'si' | 'iec' | null) => {
        if (!value) return;
        setFormatFieldValue(
            'type',
            value === 'si'
                ? CustomFormatType.BYTES_SI
                : CustomFormatType.BYTES_IEC,
        );

        setFormatFieldValue('compact', undefined);
    };

    const dataTypeSelect = (
        <Select
            className={classes.dataTypeSelect}
            value={dataType}
            onChange={(value) =>
                value && onDataTypeChange(value as TableCalculationType)
            }
            data={dataTypeOptions}
            allowDeselect={false}
            leftSection={
                <MantineIcon icon={selectedDataTypeMeta.icon} size="sm" />
            }
            renderOption={renderDataTypeOption}
            checkIconPosition="right"
            size="xs"
        />
    );

    const isNumeric = dataType === TableCalculationType.NUMBER;
    const isPlainNumeric =
        isNumeric && numericPill === CustomFormatType.DEFAULT;

    const headerRow = (
        <Group justify="space-between" align="center" wrap="nowrap">
            <Group gap="md" align="center" wrap="nowrap">
                <Text size="sm" fw={600}> <ShuziBiText i18nKey="lightdash:ui_format_d91677e9" /> </Text>
                {dataTypeSelect}
            </Group>
            {previewValue !== null && (
                <Group gap={6} wrap="nowrap" className={classes.preview}>
                    <MantineIcon
                        icon={IconArrowRight}
                        size="sm"
                        className={classes.previewArrow}
                    />
                    <Text className={classes.previewValue}>{previewValue}</Text>
                </Group>
            )}
        </Group>
    );

    if (
        dataType === TableCalculationType.STRING ||
        dataType === TableCalculationType.BOOLEAN
    ) {


        return (
            <Stack gap={2}>
                {headerRow}
                <Box className={`${classes.card} ${classes.cardEmpty}`}>
                    <Box className={classes.emptyBody}>
                        <Text size="xs" c="dimmed" fs="italic"> <ShuziBiText i18nKey="lightdash:ui_no_formatting_options_for_this_type_e15a3a64" /> </Text>
                    </Box>
                </Box>
            </Stack>
        );
    }

    const pills = isNumeric ? numericPills : datePills;
    const activePillValue: string = isNumeric ? numericPill : datePill;
    const onPillClick = (value: string) => {
        if (isNumeric) {
            handleNumericPillChange(value as NumericPill);
        } else {
            handleDatePillChange(value as DatePill);
        }
    };

    return (
        <Stack gap={2}>
            {headerRow}
            <Box className={classes.card}>
                <Box className={classes.topRow}>
                    <Group gap={6} wrap="wrap" className={classes.pillsGroup}>
                        {pills.map((p) => {
                            const isActive = activePillValue === p.value;
                            return (
                                <Button
                                    key={p.value}
                                    size="compact-xs"
                                    variant={isActive ? 'filled' : 'default'}
                                    color={isActive ? 'blue' : undefined}
                                    onClick={() => onPillClick(p.value)}
                                    className={classes.pillButton}
                                >
                                    {p.label}
                                </Button>
                            );
                        })}
                    </Group>
                </Box>

                <Box className={classes.divider} />

                <Box className={classes.subBody}>
                    {isPlainNumeric && (
                        <Text size="xs" c="dimmed" fs="italic"> <ShuziBiText i18nKey="lightdash:ui_no_further_options_for_this_preset_c20311b5" /> </Text>
                    )}

                    {isNumeric && format.type === CustomFormatType.NUMBER && (
                        <Group gap="md" wrap="wrap" align="flex-end">
                            <NumberInput
                                className={classes.subFieldInputNarrow}
                                size="xs"
                                min={0}
                                label={shuziBiTranslate("lightdash:ui_decimals_8b249210")}
                                placeholder={shuziBiTranslate("lightdash:ui_auto_c6888ac4")}
                                {...{
                                    ...formatInputProps('round'),
                                    onChange: (value) =>
                                        setFormatFieldValue(
                                            'round',
                                            optionalNumber(value),
                                        ),
                                }}
                            />
                            <Select
                                className={classes.subFieldSelectNarrow}
                                size="xs"
                                clearable
                                label={shuziBiTranslate("lightdash:ui_compact_4b1d3223")}
                                placeholder={shuziBiTranslate("lightdash:native_dateZoom_none")}
                                data={compactSelectData}
                                value={compactValidValue}
                                onChange={(value) =>
                                    setFormatFieldValue(
                                        'compact',
                                        !value || !(value in CompactConfigMap)
                                            ? undefined
                                            : value,
                                    )
                                }
                            />
                            <TextInput
                                className={classes.subFieldTextNarrow}
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_prefix_941d83b8")}
                                placeholder="$"
                                {...formatInputProps('prefix')}
                            />
                            <TextInput
                                className={classes.subFieldTextNarrow}
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_suffix_b21c82e8")}
                                placeholder={shuziBiTranslate("lightdash:ui_km_h_dc19266a")}
                                {...formatInputProps('suffix')}
                            />
                            <Select
                                className={classes.subFieldSeparator}
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_separator_15034f2b")}
                                data={separatorOptions}
                                {...formatInputProps('separator')}
                            />
                        </Group>
                    )}

                    {isNumeric && format.type === CustomFormatType.CURRENCY && (
                        <Group gap="md" wrap="wrap" align="flex-end">
                            <Select
                                className={classes.subFieldCurrency}
                                size="xs"
                                searchable
                                label={shuziBiTranslate("lightdash:ui_currency_9020ea69")}
                                placeholder={shuziBiTranslate("lightdash:ui_pick_a_currency_a704dc46")}
                                data={currencyOptions}
                                {...formatInputProps('currency')}
                            />
                            <NumberInput
                                className={classes.subFieldInput}
                                size="xs"
                                min={0}
                                label={shuziBiTranslate("lightdash:ui_decimals_8b249210")}
                                placeholder={shuziBiTranslate("lightdash:ui_auto_c6888ac4")}
                                {...{
                                    ...formatInputProps('round'),
                                    onChange: (value) =>
                                        setFormatFieldValue(
                                            'round',
                                            optionalNumber(value),
                                        ),
                                }}
                            />
                            <Select
                                className={classes.subFieldSelect}
                                size="xs"
                                clearable
                                label={shuziBiTranslate("lightdash:ui_compact_4b1d3223")}
                                placeholder={shuziBiTranslate("lightdash:native_dateZoom_none")}
                                data={compactSelectData}
                                value={compactValidValue}
                                onChange={(value) =>
                                    setFormatFieldValue(
                                        'compact',
                                        !value || !(value in CompactConfigMap)
                                            ? undefined
                                            : value,
                                    )
                                }
                            />
                        </Group>
                    )}

                    {isNumeric && format.type === CustomFormatType.PERCENT && (
                        <NumberInput
                            className={classes.subFieldInput}
                            size="xs"
                            min={0}
                            label={shuziBiTranslate("lightdash:ui_decimals_8b249210")}
                            placeholder={shuziBiTranslate("lightdash:ui_auto_c6888ac4")}
                            {...{
                                ...formatInputProps('round'),
                                onChange: (value) =>
                                    setFormatFieldValue(
                                        'round',
                                        optionalNumber(value),
                                    ),
                            }}
                        />
                    )}

                    {isNumeric && isBytes && (
                        <Group gap="md" wrap="wrap" align="flex-end">
                            <Select
                                className={classes.subFieldSelect}
                                size="xs"
                                label={shuziBiTranslate("lightdash:ui_unit_system_c2a8d568")}
                                data={bytesUnitOptions}
                                value={
                                    format.type === CustomFormatType.BYTES_IEC
                                        ? 'iec'
                                        : 'si'
                                }
                                onChange={(value) =>
                                    handleBytesUnitChange(value as 'si' | 'iec')
                                }
                                allowDeselect={false}
                            />
                            <Select
                                className={classes.subFieldSelect}
                                size="xs"
                                clearable
                                label={shuziBiTranslate("lightdash:ui_compact_4b1d3223")}
                                placeholder={shuziBiTranslate("lightdash:native_dateZoom_none")}
                                data={compactSelectData}
                                value={compactValidValue}
                                onChange={(value) =>
                                    setFormatFieldValue(
                                        'compact',
                                        !value || !(value in CompactConfigMap)
                                            ? undefined
                                            : value,
                                    )
                                }
                            />
                        </Group>
                    )}

                    {isNumeric && format.type === CustomFormatType.CUSTOM && (
                        <TextInput
                            size="xs"
                            placeholder={shuziBiTranslate("lightdash:ui_e_g_0_00_04f89457")}
                            label={
                                <Group
                                    justify="space-between"
                                    align="baseline"
                                    w="100%"
                                    gap={6}
                                >
                                    <Text size="xs" fw={500} c="ldGray.7"> <ShuziBiText i18nKey="lightdash:ui_format_expression_58c45543" /> </Text>
                                    <Anchor
                                        href="https://customformats.com"
                                        target="_blank"
                                        size="xs"
                                        className={classes.labelLink}
                                    >
                                        <Group gap={4} wrap="nowrap">
                                            <MantineIcon
                                                icon={IconExternalLink}
                                                size="sm"
                                            /> <ShuziBiText i18nKey="lightdash:ui_build_at_customformats_com_db7d4cb4" /> </Group>
                                    </Anchor>
                                </Group>
                            }
                            classNames={{ label: classes.fullWidthLabel }}
                            {...formatInputProps('custom')}
                        />
                    )}

                    {!isNumeric && datePill === CustomFormatType.DEFAULT && (
                        <Text size="xs" c="dimmed" fs="italic"> <ShuziBiText i18nKey="lightdash:ui_no_further_options_for_this_preset_c20311b5" /> </Text>
                    )}

                    {!isNumeric && datePill === CustomFormatType.CUSTOM && (
                        <DateFormatBody
                            formatInputProps={formatInputProps}
                            setFormatFieldValue={setFormatFieldValue}
                            isTimestamp={
                                dataType === TableCalculationType.TIMESTAMP
                            }
                        />
                    )}
                </Box>
            </Box>
        </Stack>
    );
};

const DateFormatBody: FC<{
    formatInputProps: Props['formatInputProps'];
    setFormatFieldValue: Props['setFormatFieldValue'];
    isTimestamp: boolean;
}> = ({ formatInputProps, setFormatFieldValue, isTimestamp }) => {
const shuziBiLocale = shuziBiUseLocale();

    const presets = isTimestamp ? TIMESTAMP_FORMATS : DATE_FORMATS;
    const sample = useMemo(() => new Date(), [shuziBiLocale]);
    const examples = useMemo(
        () =>
            presets.map((fmt) => ({
                format: fmt,
                example: formatValueWithExpression(fmt, sample),
            })),
        [presets, sample, shuziBiLocale],
    );

    return (
        <TextInput
            size="xs"
            placeholder={shuziBiTranslate("lightdash:ui_e_g_dd_mm_yyyy_or_mmmm_d_yyyy_ba15ae3b")}
            label={
                <Group
                    justify="space-between"
                    align="baseline"
                    w="100%"
                    gap={6}
                >
                    <Text size="xs" fw={500} c="ldGray.7">
                        {isTimestamp ? 'Timestamp format' : shuziBiTranslate("lightdash:ui_date_format_a6b26229")}
                    </Text>
                    <Anchor
                        href="https://customformats.com"
                        target="_blank"
                        size="xs"
                        className={classes.labelLink}
                    >
                        <Group gap={4} wrap="nowrap">
                            <MantineIcon icon={IconExternalLink} size="sm" /> <ShuziBiText i18nKey="lightdash:ui_build_at_customformats_com_db7d4cb4" /> </Group>
                    </Anchor>
                </Group>
            }
            classNames={{ label: classes.fullWidthLabel }}
            leftSection={
                <MantineIcon
                    icon={isTimestamp ? IconClockHour4 : IconCalendar}
                    size="sm"
                />
            }
            rightSection={
                <Menu position="bottom-end" width={240}>
                    <Menu.Target>
                        <Tooltip label={shuziBiTranslate("lightdash:ui_pick_a_preset_9fa4765f")}>
                            <ActionIcon size="sm" aria-label={shuziBiTranslate("lightdash:ui_pick_a_preset_9fa4765f")}>
                                <MantineIcon icon={IconChevronDown} size="sm" />
                            </ActionIcon>
                        </Tooltip>
                    </Menu.Target>
                    <Menu.Dropdown>
                        {examples.map(({ format: fmt, example }) => (
                            <Menu.Item
                                key={fmt}
                                onClick={() =>
                                    setFormatFieldValue('custom', fmt)
                                }
                            >
                                <Stack gap={0}>
                                    <Text size="xs" fw={600} c="ldDark.8">
                                        {example}
                                    </Text>
                                    <Text size="xs" c="ldGray.5">
                                        {fmt}
                                    </Text>
                                </Stack>
                            </Menu.Item>
                        ))}
                    </Menu.Dropdown>
                </Menu>
            }
            {...formatInputProps('custom')}
        />
    );
};
