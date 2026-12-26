// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, biTranslateSource as shuziBiTranslateSource, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    Compact,
    CompactConfigMap,
    convertCustomFormatToFormatExpression,
    currencies,
    CustomFormatType,
    DimensionType,
    findCompactConfig,
    formatValueWithExpression,
    getCompactOptionsForFormatType,
    MetricType,
    NumberSeparator,
    TableCalculationType,
    type CustomFormat,
} from '@lightdash/common';
import {
    Anchor,
    Box,
    Flex,
    Grid,
    Group,
    Paper,
    SegmentedControl,
    Select,
    Stack,
    Text,
    TextInput,
} from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';
import {
    IconCalendar,
    IconClockHour4,
    IconExternalLink,
} from '@tabler/icons-react';
import { useMemo, type FC } from 'react';
import { type ValueOf } from 'type-fest';
import { optionalNumber } from '../../../utils/numberInputUtils';
import MantineIcon from '../../common/MantineIcon';
import { NumberInput } from '../../common/NumberInput';
import { PolymorphicPaperButton } from '../../common/PolymorphicPaperButton';
import { getFormatTypeLabel } from './getFormatSummary';

type Props = {
    formatInputProps: (
        path: keyof CustomFormat,
    ) => ReturnType<UseFormReturnType<CustomFormat>['getInputProps']>;
    format: CustomFormat;
    setFormatFieldValue: (
        path: keyof CustomFormat,
        value: ValueOf<CustomFormat>,
    ) => void;
    itemType?: DimensionType | MetricType | TableCalculationType;
    compact?: boolean;
};

const numericFormatTypeOptions = [
    CustomFormatType.DEFAULT,
    CustomFormatType.PERCENT,
    CustomFormatType.CURRENCY,
    CustomFormatType.NUMBER,
    CustomFormatType.BYTES_SI,
    CustomFormatType.BYTES_IEC,
    CustomFormatType.CUSTOM,
];

const dateFormatTypeOptions = [
    CustomFormatType.DEFAULT,
    CustomFormatType.DATE,
    CustomFormatType.TIMESTAMP,
];

const formatSeparatorOptions = [
    {
        value: NumberSeparator.DEFAULT,
        get label() { return shuziBiTranslate("lightdash:ui_default_separator_2f7109c0"); },
    },
    {
        value: NumberSeparator.COMMA_PERIOD,
        label: '100,000.00',
    },
    {
        value: NumberSeparator.SPACE_PERIOD,
        label: '100 000.00',
    },
    {
        value: NumberSeparator.PERIOD_COMMA,
        label: '100.000,00',
    },
    {
        value: NumberSeparator.NO_SEPARATOR_PERIOD,
        label: '100000.00',
    },
    {
        value: NumberSeparator.APOSTROPHE_PERIOD,
        label: "100'000.00",
    },
];

const formatCurrencyOptions = currencies.map((c) => {
    const currencyFormat = Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: c,
    });

    return {
        value: c,
        label: `${c} (${currencyFormat
            .format(1234.56)
            .replace(/\u00A0/, ' ')})`,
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

export const FormatForm: FC<Props> = ({
    formatInputProps,
    setFormatFieldValue,
    format,

    itemType,
    compact = false,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const formatType = format.type;
    const formatExpression = convertCustomFormatToFormatExpression(format);
    const usesRuntimeOnlyFormatExpression =
        format.compact === Compact.AUTO &&
        (format.type === CustomFormatType.NUMBER ||
            format.type === CustomFormatType.CURRENCY);

    const isDateField = useMemo(() => {
        return (
            itemType === DimensionType.DATE ||
            itemType === DimensionType.TIMESTAMP ||
            itemType === MetricType.DATE ||
            itemType === MetricType.TIMESTAMP ||
            itemType === TableCalculationType.DATE ||
            itemType === TableCalculationType.TIMESTAMP
        );
    }, [itemType, shuziBiLocale]);

    const sampleDate = useMemo(() => new Date(), [shuziBiLocale]);

    const validCompactValue = useMemo(() => {
        const currentCompact = format.compact;
        if (!currentCompact) return null;

        const validCompacts = getCompactOptionsForFormatType(formatType);
        const compactConfig = findCompactConfig(currentCompact);

        return compactConfig && validCompacts.includes(compactConfig.compact)
            ? currentCompact
            : null;
    }, [format.compact, formatType, shuziBiLocale]);

    const formatTypeOptions = isDateField
        ? dateFormatTypeOptions
        : numericFormatTypeOptions;


    const isDateType =
        formatType === CustomFormatType.DATE ||
        formatType === CustomFormatType.TIMESTAMP ||
        (isDateField && formatType === CustomFormatType.CUSTOM);


    const isTimestampField =
        itemType === DimensionType.TIMESTAMP ||
        itemType === MetricType.TIMESTAMP ||
        itemType === TableCalculationType.TIMESTAMP;

    const dateExamples = useMemo(() => {
        const formats = isTimestampField ? TIMESTAMP_FORMATS : DATE_FORMATS;

        return formats.map((fmt) => ({
            format: fmt,
            example: formatValueWithExpression(fmt, sampleDate),
        }));
    }, [isTimestampField, sampleDate, shuziBiLocale]);


    const datePreview = useMemo(() => {
        if (!isDateType) return null;
        if (!format.custom) return null;
        try {
            return formatValueWithExpression(format.custom, sampleDate);
        } catch {
            return 'Invalid format';
        }
    }, [isDateType, format.custom, sampleDate, shuziBiLocale]);

    return (
        <Grid gap="md" columns={12}>

            {isDateField ? (
                <Grid.Col span={12}>
                    <Stack gap="xs">
                        <Text size="sm" fw={500}> <ShuziBiText i18nKey="lightdash:ui_format_d91677e9" /> </Text>
                        <SegmentedControl
                            w="fit-content"
                            size="sm"
                            data={[
                                {
                                    label: shuziBiTranslate("lightdash:native_filters_summary_default"),
                                    value: CustomFormatType.DEFAULT,
                                },
                                { label: shuziBiTranslate("lightdash:ui_custom_f22813ad"), value: 'custom' },
                            ]}
                            value={
                                format.type === CustomFormatType.DEFAULT
                                    ? CustomFormatType.DEFAULT
                                    : 'custom'
                            }
                            onChange={(value) => {
                                if (value === CustomFormatType.DEFAULT) {
                                    setFormatFieldValue(
                                        'type',
                                        CustomFormatType.DEFAULT,
                                    );
                                    setFormatFieldValue('custom', undefined);
                                } else {
                                    setFormatFieldValue(
                                        'type',
                                        CustomFormatType.CUSTOM,
                                    );
                                }
                            }}
                        />
                    </Stack>
                </Grid.Col>
            ) : (
                <Grid.Col span={compact ? 12 : 4}>
                    <Select
                        label={shuziBiTranslate("lightdash:ui_format_type_3104cc33")}
                        data={formatTypeOptions.map((type) => ({
                            value: type,
                            label: getFormatTypeLabel(type),
                        }))}
                        {...{
                            ...formatInputProps('type'),
                            onChange: (value) => {
                                if (value) {
                                    setFormatFieldValue(
                                        'type',
                                        value as CustomFormatType,
                                    );
                                    setFormatFieldValue('compact', undefined);
                                    if (
                                        value !== CustomFormatType.CUSTOM &&
                                        value !== CustomFormatType.DATE &&
                                        value !== CustomFormatType.TIMESTAMP
                                    ) {
                                        setFormatFieldValue(
                                            'custom',
                                            undefined,
                                        );
                                    }
                                }
                            },
                        }}
                    />
                </Grid.Col>
            )}


            {isDateType && (
                <Grid.Col span={12}>
                    <Stack gap="md">
                        <Flex
                            align={compact ? 'stretch' : 'flex-end'}
                            direction={compact ? 'column' : 'row'}
                            gap="md"
                        >
                            <TextInput
                                flex={1}
                                maw={compact ? undefined : 400}
                                leftSection={
                                    <MantineIcon
                                        icon={
                                            isTimestampField
                                                ? IconClockHour4
                                                : IconCalendar
                                        }
                                        color="dimmed"
                                    />
                                }
                                label={shuziBiTranslate("lightdash:ui_custom_format_43494dec")}
                                placeholder={shuziBiTranslate("lightdash:ui_e_g_dd_mm_yyyy_or_mmmm_d_yyyy_ba15ae3b")}
                                {...({ ...formatInputProps('custom'), value: format.custom ?? '' })}
                            />
                            {format.custom && (
                                <Box pb={2}>
                                    <Text size="xs" c="dimmed" fw={500} mb={4}> <ShuziBiText i18nKey="lightdash:ui_result_14c6c425" /> </Text>
                                    <Paper
                                        px="md"
                                        h={36}
                                        display="flex"
                                        radius="md"
                                        bg="ldGray.0"
                                    >
                                        <Text
                                            size="sm"
                                            fw={600}
                                            c={
                                                datePreview === 'Invalid format'
                                                    ? 'red.6'
                                                    : 'inherit'
                                            }
                                        >
                                            {datePreview || '...'}
                                        </Text>
                                    </Paper>
                                </Box>
                            )}
                        </Flex>

                        <Stack gap="xs">
                            <Group gap="xs">
                                <Text size="xs" c="dimmed" fw={500}> <ShuziBiText i18nKey="lightdash:ui_common_formats_35b61080" /> </Text>
                                <Anchor
                                    href="https://customformats.com"
                                    target="_blank"
                                    size="xs"
                                >
                                    <MantineIcon
                                        icon={IconExternalLink}
                                        size="sm"
                                        color="blue.6"
                                    />
                                </Anchor>
                            </Group>
                            <Flex gap="xs" wrap="wrap">
                                {dateExamples.map(
                                    ({ format: fmt, example }) => (
                                        <PolymorphicPaperButton
                                            key={fmt}
                                            withBorder
                                            p="xs"
                                            shadow="none"
                                            radius="md"
                                            onClick={() =>
                                                setFormatFieldValue(
                                                    'custom',
                                                    fmt,
                                                )
                                            }
                                        >
                                            <Text
                                                size="xs"
                                                c="ldDark.8"
                                                fw={500}
                                            >
                                                {example}
                                            </Text>
                                            <Text size="xs" c="ldGray.5">
                                                {fmt}
                                            </Text>
                                        </PolymorphicPaperButton>
                                    ),
                                )}
                            </Flex>
                        </Stack>
                    </Stack>
                </Grid.Col>
            )}


            {formatType === CustomFormatType.CUSTOM && !isDateField && (
                <Grid.Col span={12}>
                    <TextInput
                        label={shuziBiTranslate("lightdash:ui_format_expression_58c45543")}
                        placeholder={shuziBiTranslate("lightdash:ui_e_g_0_00_04f89457")}
                        description={
                            <Group gap="two">
                                <MantineIcon
                                    icon={IconExternalLink}
                                    size="sm"
                                    color="blue.6"
                                />
                                <Anchor
                                    href="https://customformats.com"
                                    target="_blank"
                                    size="xs"
                                > <ShuziBiText i18nKey="lightdash:ui_build_your_format_at_customformats_com_f828534e" /> </Anchor>
                            </Group>
                        }
                        {...({ ...formatInputProps('custom'), value: format.custom ?? '' })}
                    />
                </Grid.Col>
            )}


            {[
                CustomFormatType.CURRENCY,
                CustomFormatType.NUMBER,
                CustomFormatType.PERCENT,
                CustomFormatType.BYTES_SI,
                CustomFormatType.BYTES_IEC,
            ].includes(formatType) && (
                <>
                    {formatType === CustomFormatType.CURRENCY && (
                        <Grid.Col span={compact ? 12 : 4}>
                            <Select
                                searchable
                                label={shuziBiTranslate("lightdash:ui_currency_9020ea69")}
                                data={formatCurrencyOptions}
                                {...formatInputProps('currency')}
                            />
                        </Grid.Col>
                    )}
                    <Grid.Col span={compact ? 12 : 4}>
                        <NumberInput
                            min={0}
                            label={shuziBiTranslate("lightdash:ui_decimal_places_86b2259c")}
                            placeholder={shuziBiTranslate("lightdash:ui_auto_c6888ac4")}
                            {...{
                                ...formatInputProps('round'),
                                onChange: (value) => {
                                    setFormatFieldValue(
                                        'round',
                                        optionalNumber(value),
                                    );
                                },
                            }}
                        />
                    </Grid.Col>
                    <Grid.Col span={compact ? 12 : 4}>
                        <Select
                            label={shuziBiTranslate("lightdash:ui_separator_style_fc611ffa")}
                            data={formatSeparatorOptions}
                            {...formatInputProps('separator')}
                        />
                    </Grid.Col>
                </>
            )}


            {[
                CustomFormatType.CURRENCY,
                CustomFormatType.NUMBER,
                CustomFormatType.BYTES_SI,
                CustomFormatType.BYTES_IEC,
            ].includes(formatType) && (
                <>
                    <Grid.Col span={12}>
                        <Select
                            clearable
                            label={shuziBiTranslate("lightdash:format_abbreviation")} description={shuziBiTranslate(formatType === CustomFormatType.BYTES_SI ? "lightdash:format_abbreviation_si" : formatType === CustomFormatType.BYTES_IEC ? "lightdash:format_abbreviation_iec" : "lightdash:format_abbreviation_help")}
                            placeholder={
                                formatType === CustomFormatType.BYTES_SI
                                    ? shuziBiTranslate("lightdash:format_example_kilobytes")
                                    : formatType === CustomFormatType.BYTES_IEC
                                      ? shuziBiTranslate("lightdash:format_example_kibibytes")
                                      : shuziBiTranslate("lightdash:format_example_thousands")
                            }
                            data={getCompactOptionsForFormatType(
                                formatType,
                            ).map((c) => ({
                                value: c,
                                label: shuziBiTranslateSource(CompactConfigMap[c].label),
                            }))}
                            {...{
                                ...formatInputProps('compact'),
                                value: validCompactValue,
                                onChange: (value) => {
                                    setFormatFieldValue(
                                        'compact',
                                        !value || !(value in CompactConfigMap)
                                            ? undefined
                                            : value,
                                    );
                                },
                            }}
                        />
                    </Grid.Col>

                    {formatType === CustomFormatType.NUMBER && (
                        <>
                            <Grid.Col span={compact ? 12 : 4}>
                                <TextInput
                                    label={shuziBiTranslate("lightdash:ui_prefix_941d83b8")}
                                    placeholder={shuziBiTranslate("lightdash:ui_e_g_aaafca0c")}
                                    {...({ ...formatInputProps('prefix'), value: format.prefix ?? '' })}
                                />
                            </Grid.Col>
                            <Grid.Col span={compact ? 12 : 4}>
                                <TextInput
                                    label={shuziBiTranslate("lightdash:ui_suffix_b21c82e8")}
                                    placeholder={shuziBiTranslate("lightdash:ui_e_g_km_h_532a607e")}
                                    {...({ ...formatInputProps('suffix'), value: format.suffix ?? '' })}
                                />
                            </Grid.Col>
                        </>
                    )}
                </>
            )}


            {[
                CustomFormatType.CURRENCY,
                CustomFormatType.NUMBER,
                CustomFormatType.PERCENT,
                CustomFormatType.BYTES_SI,
                CustomFormatType.BYTES_IEC,
            ].includes(formatType) && (
                <Grid.Col span={12}>
                    <Text size="xs" c="ldGray.5"> <ShuziBiText i18nKey="lightdash:ui_format_expression_fb83e240" />{' '}
                        <Text span fw={500} c="ldGray.7">
                            {usesRuntimeOnlyFormatExpression
                                ? shuziBiTranslate("lightdash:format_runtime")
                                : formatExpression || shuziBiTranslate("lightdash:format_default_expression")}
                        </Text>
                    </Text>
                </Grid.Col>
            )}
        </Grid>
    );
};
