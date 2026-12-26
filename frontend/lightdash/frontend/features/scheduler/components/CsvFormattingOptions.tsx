// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { SchedulerFormat, type SchedulerCsvOptions } from '@lightdash/common';
import {
    Button,
    Collapse,
    Group,
    Radio,
    SimpleGrid,
    Stack,
    Tooltip,
} from '@mantine/core';
import {
    IconChevronDown,
    IconChevronUp,
    IconHelpCircle,
    IconSettings,
} from '@tabler/icons-react';
import { useState, type FC, type ReactNode } from 'react';
import MantineIcon from '../../../components/common/MantineIcon';
import { NumberInput } from '../../../components/common/NumberInput';
import useHealth from '../../../hooks/health/useHealth';
import { Limit, Values } from './types';

type XlsxFileLayout = NonNullable<SchedulerCsvOptions['xlsxFileLayout']>;

export type LimitVariant = 'full' | 'tableOrAll';

type CsvFormattingOptionsProps = {
    format: SchedulerFormat.CSV | SchedulerFormat.XLSX;
    formatted: Values;
    onFormattedChange: (value: Values) => void;
    limit: Limit;
    onLimitChange: (value: Limit) => void;
    customLimit: number;
    onCustomLimitChange: (value: number) => void;
    exportPivotedData: boolean;
    onExportPivotedDataChange: (value: boolean) => void;
    xlsxFileLayout: XlsxFileLayout;
    onXlsxFileLayoutChange: (value: XlsxFileLayout) => void;

    inline?: boolean;


    limitVariant?: LimitVariant;

    hideExportPivotedData?: boolean;
};

const HelpTooltip: FC<{ label: string }> = ({ label }) => (
    <Tooltip maw={300} label={label} position="top">
        <MantineIcon
            icon={IconHelpCircle}
            size="md"
            display="inline"
            color="gray"
            style={{
                marginLeft: '4px',
                marginBottom: '-4px',
            }}
        />
    </Tooltip>
);

export const CsvFormattingOptions: FC<CsvFormattingOptionsProps> = ({
    format,
    formatted,
    onFormattedChange,
    limit,
    onLimitChange,
    customLimit,
    onCustomLimitChange,
    exportPivotedData,
    onExportPivotedDataChange,
    xlsxFileLayout,
    onXlsxFileLayoutChange,
    inline = false,
    limitVariant = 'full',
    hideExportPivotedData = false,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const health = useHealth();
    const [showFormatting, setShowFormatting] = useState(false);

    const optionGroups: ReactNode = (
        <>
            <Radio.Group
                label={shuziBiTranslate("lightdash:ui_values_3d0b49d0")}
                value={formatted}
                onChange={(value) => onFormattedChange(value as Values)}
            >
                <Stack gap="xxs" pt="xs">
                    <Radio label={shuziBiTranslate("lightdash:ui_formatted_cc7592ab")} value={Values.FORMATTED} />
                    <Radio label={shuziBiTranslate("lightdash:ui_raw_22fe9db5")} value={Values.RAW} />
                </Stack>
            </Radio.Group>
            {!hideExportPivotedData && (
                <Radio.Group
                    label={
                        <> <ShuziBiText i18nKey="lightdash:ui_layout_3d966ed4" /> <HelpTooltip label={shuziBiTranslate("lightdash:ui_applies_to_cartesian_charts_with_pivoted_dimensions_grouped_keeps_the_chart_s_co_f8ec8dd9")} />
                        </>
                    }
                    value={exportPivotedData ? 'pivoted' : 'unpivoted'}
                    onChange={(value) =>
                        onExportPivotedDataChange(value === 'pivoted')
                    }
                >
                    <Stack gap="xxs" pt="xs">
                        <Radio label={shuziBiTranslate("lightdash:ui_grouped_1b0dda82")} value="pivoted" />
                        <Radio label={shuziBiTranslate("lightdash:ui_flat_f578057a")} value="unpivoted" />
                    </Stack>
                </Radio.Group>
            )}
            <Stack gap="xs">
                <Radio.Group
                    label={shuziBiTranslate("lightdash:ui_limit_be57c764")}
                    value={limit}
                    onChange={(value) => onLimitChange(value as Limit)}
                >
                    <Stack gap="xxs" pt="xs">
                        <Radio label={shuziBiTranslate("lightdash:ui_results_in_table_d2b13e22")} value={Limit.TABLE} />
                        <Radio label={shuziBiTranslate("lightdash:ui_all_results_3b1aec72")} value={Limit.ALL} />
                        {limitVariant === 'full' && (
                            <Radio label={shuziBiTranslate("lightdash:ui_custom_b497c0b7")} value={Limit.CUSTOM} />
                        )}
                    </Stack>
                </Radio.Group>
                {limitVariant === 'full' && limit === Limit.CUSTOM && (
                    <NumberInput
                        w={150}
                        min={1}
                        required
                        value={customLimit}
                        onChange={(value) =>
                            onCustomLimitChange(Number(value) || 1)
                        }
                    />
                )}

                {limitVariant === 'full' &&
                    (limit === Limit.ALL || limit === Limit.CUSTOM) && (
                        <i> <ShuziBiText i18nKey="lightdash:ui_results_are_limited_to_92397502" />{' '}
                            {Number(
                                health.data?.query.csvCellsLimit || 100000,
                            ).toLocaleString()}{' '} <ShuziBiText i18nKey="lightdash:ui_cells_for_each_file_5b3a7df5" /> </i>
                    )}
                {limitVariant === 'tableOrAll' && limit === Limit.ALL && (
                    <i> <ShuziBiText i18nKey="lightdash:ui_queries_that_hit_their_row_limit_are_re_run_without_a_limit_at_delivery_time_thi_e3f7cd75" /> </i>
                )}
            </Stack>
            {format === SchedulerFormat.XLSX && (
                <Radio.Group
                    label={
                        <> <ShuziBiText i18nKey="lightdash:ui_xlsx_output_f682f515" /> <HelpTooltip label={shuziBiTranslate("lightdash:ui_separate_files_puts_each_dashboard_tile_in_its_own_xlsx_file_inside_a_zip_single_71da4992")} />
                        </>
                    }
                    value={xlsxFileLayout}
                    onChange={(value) =>
                        onXlsxFileLayoutChange(value as XlsxFileLayout)
                    }
                >
                    <Stack gap="xxs" pt="xs">
                        <Radio label={shuziBiTranslate("lightdash:ui_separate_files_zip_79c1e830")} value="zip" />
                        <Radio label={shuziBiTranslate("lightdash:ui_single_workbook_4cd13a7c")} value="workbook" />
                    </Stack>
                </Radio.Group>
            )}
        </>
    );

    if (inline) {
        return (
            <SimpleGrid cols={2} spacing="lg" verticalSpacing="lg">
                {optionGroups}
            </SimpleGrid>
        );
    }

    return (
        <>
            <Button
                variant="subtle"
                size="compact-sm"
                style={{ alignSelf: 'start' }}
                leftSection={<MantineIcon icon={IconSettings} />}
                rightSection={
                    <MantineIcon
                        icon={showFormatting ? IconChevronUp : IconChevronDown}
                    />
                }
                onClick={() => setShowFormatting((old) => !old)}
            > <ShuziBiText i18nKey="lightdash:ui_formatting_options_151d1895" /> </Button>
            <Collapse expanded={showFormatting} pl="md">
                <Group align="start" gap="xxl">
                    {optionGroups}
                </Group>
            </Collapse>
        </>
    );
};
