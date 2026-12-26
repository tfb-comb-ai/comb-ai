// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import {
    DownloadFileType,
    formatDate,
    type ConditionalFormattingConfig,
    type DownloadOptions,
    type PivotConfig,
} from '@lightdash/common';
import {
    Alert,
    Button,
    Group,
    Paper,
    SegmentedControl,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
    IconHelpCircle,
    IconInfoCircle,
    IconTableExport,
} from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query-v4';
import { memo, useState, type FC, type ReactNode } from 'react';
import { pollJobStatus } from '../../features/scheduler/hooks/useScheduler';
import { saveExport } from '@/lightdash/adapter/export/downloads'; // SHUZI-PATCH
import useHealth from '../../hooks/health/useHealth';
import useToaster from '../../hooks/toaster/useToaster';
import { scheduleDownloadQuery } from '../../hooks/useQueryResults';
import useUser from '../../hooks/user/useUser';
import { Can } from '../../providers/Ability';
import MantineIcon from '../common/MantineIcon';
import { NumberInput } from '../common/NumberInput';
import classes from './ExportResults.module.css';
import { Limit } from './types';

type ExportCsvRenderProps = {
    onExport: () => Promise<unknown>;
    isExporting: boolean;
};

const EXPORT_DATA_LAYOUT = {
    PIVOTED: 'pivoted',
    UNPIVOTED: 'unpivoted',
} as const;

enum Values {
    FORMATTED = 'formatted',
    RAW = 'raw',
}

export type ExportResultsProps = {
    projectUuid: string;
    totalResults: number | undefined;
    getDownloadQueryUuid: (
        limit: number | null,
        limitType: Limit,
        exportPivotedData?: boolean,
    ) => Promise<string>;
    columnOrder?: string[];
    customLabels?: Record<string, string>;
    hiddenFields?: string[];
    showTableNames?: boolean;
    chartName?: string;
    pivotConfig?: PivotConfig;
    conditionalFormattings?: ConditionalFormattingConfig[];
    showColumnTotals?: boolean;
    hideLimitSelection?: boolean;
    forceShowLimitSelection?: boolean;
    renderDialogActions?: (renderProps: ExportCsvRenderProps) => ReactNode;
};

const TOAST_KEY = 'exporting-results';

const ExportResults: FC<ExportResultsProps> = memo(
    ({
        projectUuid,
        totalResults,
        getDownloadQueryUuid,
        columnOrder,
        customLabels,
        hiddenFields,
        showTableNames,
        chartName,
        pivotConfig,
        conditionalFormattings,
        showColumnTotals,
        hideLimitSelection = false,
        forceShowLimitSelection = false,
        renderDialogActions,
    }) => {
const shuziBiLocale = shuziBiUseLocale();

        const { showToastError, showToastInfo, showToastWarning } =
            useToaster();

        const user = useUser(true);
        const health = useHealth();
        const [limit, setLimit] = useState<Limit>(Limit.TABLE);
        const [customLimit, setCustomLimit] = useState<number>(1);
        const [format, setFormat] = useState<string>(Values.FORMATTED);
        const [exportPivotedData, setExportPivotedData] = useState(true);
        const [fileType, setFileType] = useState<DownloadFileType>(
            DownloadFileType.CSV,
        );

        const [hasExported, setHasExported] = useState(false);
        const { isLoading: isExporting, mutateAsync: exportMutation } =
            useMutation(
                ['export-results', fileType],
                async () => {
                    const queryUuid = await getDownloadQueryUuid(
                        limit === Limit.CUSTOM
                            ? customLimit
                            : limit === Limit.TABLE
                              ? (totalResults ?? 0)
                              : null,
                        limit,
                        exportPivotedData,
                    );

                    const downloadOptions: DownloadOptions = {
                        fileType,
                        onlyRaw: format === Values.RAW,
                        columnOrder,
                        customLabels,
                        hiddenFields,
                        showTableNames,
                        pivotConfig: exportPivotedData
                            ? pivotConfig
                            : undefined,
                        exportPivotedData,
                        attachmentDownloadName: chartName
                            ? `${chartName}_${formatDate(new Date())}`
                            : undefined,
                        conditionalFormattings:
                            fileType === DownloadFileType.XLSX &&
                            (!pivotConfig || !exportPivotedData)
                                ? conditionalFormattings
                                : undefined,

                        showColumnTotals:
                            exportPivotedData && pivotConfig
                                ? undefined
                                : showColumnTotals,
                    };

                    return scheduleDownloadQuery(
                        projectUuid,
                        queryUuid,
                        downloadOptions,
                    );
                },
                {
                    onMutate: () => {
                        setHasExported(false);
                        showToastInfo({
                            title: shuziBiTranslate("lightdash:ui_exporting_results_ca8fef8b"),
                            subtitle: 'This may take a few minutes...',
                            loading: true,
                            key: TOAST_KEY,
                            autoClose: false,
                        });
                    },
                    onSuccess: (response) => {
                        pollJobStatus(response.jobId)
                            .then(async (details) => {
                                if (!details?.fileUrl) {
                                    throw new Error(
                                        'The export did not return a download URL.',
                                    );
                                }
                                await saveExport(details.fileUrl, `${chartName || 'results'}_${formatDate(new Date())}.${fileType}`); // SHUZI-PATCH
                                setHasExported(true);
                                notifications.hide(TOAST_KEY);

                                if (details?.truncated) {
                                    showToastWarning({
                                        title: shuziBiTranslate("lightdash:ui_the_results_in_this_export_have_been_limited_ea5848c9"),
                                        subtitle:
                                            'The export was truncated due to size constraints.',
                                    });
                                }
                            })
                            .catch((error: Error) => {
                                notifications.hide(TOAST_KEY);
                                showToastError({
                                    title: shuziBiTranslate("lightdash:ui_unable_to_download_results_a4ca5b10"),
                                    subtitle: error.message,
                                });
                            });
                    },
                    onError: (error: { error: Error }) => {
                        notifications.hide(TOAST_KEY);

                        showToastError({
                            title: shuziBiTranslate("lightdash:ui_unable_to_download_results_a4ca5b10"),
                            subtitle: error?.error?.message,
                        });
                    },
                },
            );

        if (!totalResults || totalResults <= 0) {
            return <Alert color="gray"><ShuziBiText i18nKey="lightdash:ui_no_data_to_export_cdcbe5d3" /></Alert>;
        }

        const csvCellsLimit = health.data?.query?.csvCellsLimit || 100000;
        const maxColumnLimit = health.data?.pivotTable?.maxColumnLimit || 60;
        const isPivotTable = exportPivotedData && !!pivotConfig;
        const isDialog = !!renderDialogActions;
        const showLimitNote =
            isPivotTable ||
            (fileType === DownloadFileType.XLSX &&
                (limit === Limit.ALL || limit === Limit.CUSTOM) &&
                !isPivotTable);

        const limitSelection = (
            <Stack gap="sm">
                <SegmentedControl
                    size="sm"
                    fullWidth
                    value={limit}
                    onChange={(value) => setLimit(value as Limit)}
                    data={[
                        {
                            label: shuziBiTranslate("lightdash:ui_table_rows_7482c0a4"),
                            value: Limit.TABLE,
                        },
                        {
                            label: (
                                <span
                                    data-tour-scope="manage:ChangeCsvResults"
                                    data-tour-step="2"
                                    data-tour-route="/projects/:projectUuid/saved/:savedQueryUuid"
                                    data-tour-label="Choose All results"
                                    data-tour-title="Change the rows exported"
                                    data-tour-docs="explore/share-charts.mdx#choosing-how-many-rows-an-export-contains:p2:1"
                                    data-tour-interactive="true"
                                    data-tour-via='[data-tour-nav="browse"] >> [data-tour-nav="all-charts"] >> [data-tour-anchor="chart-row"][data-tour-value="Orders over time"] >> [data-tour-anchor="results-heading"] >> [data-tour-anchor="export-results"] >> [data-tour-anchor="export-choose-download"]?'
                                    data-tour-then='[data-tour-anchor="export-download"]'
                                > <ShuziBiText i18nKey="lightdash:ui_all_results_f674b8b1" /> </span>
                            ),
                            value: Limit.ALL,
                        },
                        {
                            label: shuziBiTranslate("lightdash:ui_custom_f22813ad"),
                            value: Limit.CUSTOM,
                        },
                    ]}
                />
                {limit === Limit.CUSTOM && (
                    <NumberInput
                        label={shuziBiTranslate("lightdash:ui_rows_to_export_de6588a0")}
                        size="sm"
                        min={1}
                        allowDecimal={false}
                        required
                        value={customLimit}
                        onChange={(value) => setCustomLimit(Number(value))}
                        maw={160}
                    />
                )}
            </Stack>
        );

        const layoutSelection = pivotConfig ? (
            <Stack gap="sm">
                <Stack gap={4}>
                    <Group gap={4}>
                        <Text fw={600} fz="sm"> <ShuziBiText i18nKey="lightdash:ui_layout_3d966ed4" /> </Text>
                        <Tooltip
                            maw={300}
                            label={shuziBiTranslate("lightdash:ui_grouped_keeps_the_chart_s_pivoted_columns_flat_exports_the_raw_rows_behind_the_chart_29a5dbf3")}
                            position="top"
                        >
                            <div>
                                <MantineIcon
                                    icon={IconHelpCircle}
                                    size="sm"
                                    color="gray"
                                />
                            </div>
                        </Tooltip>
                    </Group>
                    <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_choose_whether_to_export_the_chart_s_grouped_layout_or_the_underlying_flat_rows_4326e3b7" /> </Text>
                </Stack>
                <SegmentedControl
                    size="sm"
                    fullWidth
                    value={
                        exportPivotedData
                            ? EXPORT_DATA_LAYOUT.PIVOTED
                            : EXPORT_DATA_LAYOUT.UNPIVOTED
                    }
                    onChange={(value) =>
                        setExportPivotedData(
                            value === EXPORT_DATA_LAYOUT.PIVOTED,
                        )
                    }
                    data={[
                        {
                            label: shuziBiTranslate("lightdash:ui_grouped_1b0dda82"),
                            value: EXPORT_DATA_LAYOUT.PIVOTED,
                        },
                        {
                            label: shuziBiTranslate("lightdash:ui_flat_f578057a"),
                            value: EXPORT_DATA_LAYOUT.UNPIVOTED,
                        },
                    ]}
                />
            </Stack>
        ) : null;

        return (
            <Stack
                gap="md"
                miw={0}
                w={isDialog ? '100%' : 'min(32rem, calc(100vw - 64px))'}
                maw="100%"
                mah={isDialog ? undefined : 'calc(100dvh - 160px)'}
                className={isDialog ? undefined : classes.popover}


                data-tour-scope="manage:ExportCsv"
                data-tour-step="1"
                data-tour-route="/projects/:projectUuid/saved/:savedQueryUuid"
                data-tour-label="A download keeps the table's rows"
                data-tour-docs="explore/share-charts.mdx#download-results-or-a-chart-image:1"
                data-tour-return="none"
                data-tour-resultdocs="explore/share-charts.mdx#choosing-how-many-rows-an-export-contains:p2:1"
            >
                {isDialog && (
                    <Stack gap="xs">
                        <Text fz="xs" fw={600} tt="uppercase" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_export_configuration_afd3159c" /> </Text>
                        <Text fz="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_choose_the_file_type_value_format_and_result_scope_for_this_export_46c9af81" /> </Text>
                    </Stack>
                )}

                <Paper
                    p="md"
                    data-tour-scope="manage:ChangeCsvResults"
                    data-tour-step="1"
                    data-tour-route="/projects/:projectUuid/saved/:savedQueryUuid"
                    data-tour-label="Choose which rows to export"
                    data-tour-busy='[data-tour-anchor="csv-export-pending"]'
                    data-tour-docs="explore/share-charts.mdx#choosing-how-many-rows-an-export-contains:1"
                    data-tour-return="none"
                    data-tour-resultdocs="explore/share-charts.mdx#choosing-how-many-rows-an-export-contains:p2:1"
                    data-tour-anchor={
                        isExporting || !hasExported
                            ? 'csv-export-pending'
                            : undefined
                    }
                >
                    <Stack gap="lg">
                        <Stack gap="sm">
                            <Stack gap={4}>
                                <Text fw={600} fz="sm"> <ShuziBiText i18nKey="lightdash:ui_file_format_fa117b75" /> </Text>
                                <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_csv_is_best_for_pipelines_xlsx_is_ready_for_spreadsheet_tools_3c6de035" /> </Text>
                            </Stack>
                            <SegmentedControl
                                size="sm"
                                fullWidth
                                value={fileType}
                                onChange={(value) =>
                                    setFileType(value as DownloadFileType)
                                }
                                data={[
                                    {
                                        label: shuziBiTranslate("lightdash:ui_csv_9e0310dd"),
                                        value: DownloadFileType.CSV,
                                    },
                                    {
                                        label: shuziBiTranslate("lightdash:ui_xlsx_a25b5ba4"),
                                        value: DownloadFileType.XLSX,
                                    },
                                ]}
                            />
                        </Stack>

                        <Stack gap="sm">
                            <Stack gap={4}>
                                <Text fw={600} fz="sm"> <ShuziBiText i18nKey="lightdash:ui_values_3d0b49d0" /> </Text>
                                <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_formatted_keeps_table_presentation_raw_uses_the_underlying_values_7ce3d6b6" /> </Text>
                            </Stack>
                            <SegmentedControl
                                size="sm"
                                fullWidth
                                value={format}
                                onChange={(value) => setFormat(value)}
                                data={[
                                    {
                                        label: shuziBiTranslate("lightdash:ui_formatted_cc7592ab"),
                                        value: Values.FORMATTED,
                                    },
                                    { label: shuziBiTranslate("lightdash:ui_raw_22fe9db5"), value: Values.RAW },
                                ]}
                            />
                        </Stack>

                        {layoutSelection}

                        {!hideLimitSelection &&
                            (forceShowLimitSelection ? (
                                <Stack gap="sm">
                                    <Stack gap={4}>
                                        <Text fw={600} fz="sm"> <ShuziBiText i18nKey="lightdash:ui_result_scope_731e66b3" /> </Text>
                                        <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_export_only_the_visible_table_rows_or_expand_the_result_set_569da3ca" /> </Text>
                                    </Stack>
                                    {limitSelection}
                                </Stack>
                            ) : (
                                <Can
                                    I="manage"
                                    this={subject('ChangeCsvResults', {
                                        organizationUuid:
                                            user.data?.organizationUuid,
                                        projectUuid: projectUuid,
                                    })}
                                >
                                    <Stack gap="sm">
                                        <Stack gap={4}>
                                            <Text fw={600} fz="sm"> <ShuziBiText i18nKey="lightdash:ui_result_scope_731e66b3" /> </Text>
                                            <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_export_only_the_visible_table_rows_or_expand_the_result_set_569da3ca" /> </Text>
                                        </Stack>
                                        {limitSelection}
                                    </Stack>
                                </Can>
                            ))}
                    </Stack>
                </Paper>

                {showLimitNote && (
                    <Stack gap="xs">
                        {isPivotTable && (
                            <Group gap="xs" wrap="nowrap" align="flex-start">
                                <MantineIcon
                                    icon={IconInfoCircle}
                                    size="sm"
                                    color="dimmed"
                                />
                                <Text size="xs" c="dimmed">
                                    <Text span fw={500} c="foreground"> <ShuziBiText i18nKey="lightdash:ui_pivot_export_limit_8a98f09c" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_pivot_exports_are_limited_to_b16a9381" />{' '}
                                    {csvCellsLimit.toLocaleString()} <ShuziBiText i18nKey="lightdash:ui_cells_and_ce3899fe" />{' '}
                                    {maxColumnLimit} <ShuziBiText i18nKey="lightdash:ui_columns_5b7d0aad" /> </Text>
                            </Group>
                        )}

                        {fileType === DownloadFileType.XLSX &&
                            (limit === Limit.ALL || limit === Limit.CUSTOM) &&
                            !isPivotTable && (
                                <Group
                                    gap="xs"
                                    wrap="nowrap"
                                    align="flex-start"
                                >
                                    <MantineIcon
                                        icon={IconInfoCircle}
                                        size="sm"
                                        color="dimmed"
                                    />
                                    <Text size="xs" c="dimmed">
                                        <Text span fw={500} c="foreground"> <ShuziBiText i18nKey="lightdash:ui_excel_row_limit_d37815e7" /> </Text>{' '} <ShuziBiText i18nKey="lightdash:ui_excel_exports_are_limited_to_1_000_000_rows_f434c745" /> </Text>
                                </Group>
                            )}
                    </Stack>
                )}

                {!renderDialogActions ? (
                    <Button
                        loading={isExporting}
                        size="sm"
                        leftSection={<MantineIcon icon={IconTableExport} />}
                        onClick={() => exportMutation()}
                        data-testid="chart-export-results-button"

                        data-tour-anchor="export-download"
                        data-tour-hint="Click Download"
                        ml="auto"
                    > <ShuziBiText i18nKey="lightdash:ui_download_816ce026" /> </Button>
                ) : (
                    <Stack gap="sm">
                        {renderDialogActions({
                            onExport: exportMutation,
                            isExporting,
                        })}
                    </Stack>
                )}
            </Stack>
        );
    },
);

export default ExportResults;
