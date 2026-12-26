// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    SchedulerFormat,
    type Dashboard,
    type SchedulerCsvOptions,
} from '@lightdash/common';
import {
    Button,
    Checkbox,
    Group,
    Input,
    MultiSelect,
    SegmentedControl,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import {
    IconCsv,
    IconFileExport,
    IconFileTypeXls,
    IconHelpCircle,
    IconLayoutDashboard,
    IconScreenshot,
} from '@tabler/icons-react';
import { useCallback, useState, type FC } from 'react';
import { PreviewAndCustomizeScreenshot } from '../../../features/preview';
import { CsvFormattingOptions } from '../../../features/scheduler/components/CsvFormattingOptions';
import { Limit, Values } from '../../../features/scheduler/components/types';
import { CUSTOM_WIDTH_OPTIONS } from '../../../features/scheduler/constants';
import {
    useExportDashboardContent,
    useExportDashboardContentPreview,
} from '../../../hooks/dashboard/useDashboard';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';
import Callout from '../Callout';
import MantineIcon from '../MantineIcon';
import MantineModal, { type MantineModalProps } from '../MantineModal';

type DashboardExportModalProps = Pick<
    MantineModalProps,
    'opened' | 'onClose'
> & {
    gridWidth: number;
    dashboard: Dashboard;
};

export const DashboardExportModal: FC<DashboardExportModalProps> = ({
    opened,
    onClose,
    gridWidth,
    dashboard,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [exportType, setExportType] = useState<
        SchedulerFormat.IMAGE | SchedulerFormat.CSV | SchedulerFormat.XLSX
    >(SchedulerFormat.IMAGE);
    const exportDashboardContentMutation = useExportDashboardContent();
    const dashboardFilters = useDashboardContext((c) => c.allFilters);
    const dateZoomGranularity = useDashboardContext(
        (c) => c.dateZoomGranularity,
    );
    const parameterValues = useDashboardContext((c) => c.parameterValues);

    const [previews, setPreviews] = useState<Record<string, string>>({});
    const [previewChoice, setPreviewChoice] = useState<
        (typeof CUSTOM_WIDTH_OPTIONS)[number]['value'] | undefined
    >(CUSTOM_WIDTH_OPTIONS[1].value);
    const exportPreviewMutation = useExportDashboardContentPreview();

    const [formatted, setFormatted] = useState<Values>(Values.FORMATTED);
    const [limit, setLimit] = useState<Limit>(Limit.TABLE);
    const [customLimit, setCustomLimit] = useState(1);
    const [exportPivotedData, setExportPivotedData] = useState(true);
    const [xlsxFileLayout, setXlsxFileLayout] =
        useState<NonNullable<SchedulerCsvOptions['xlsxFileLayout']>>('zip');
    const isDashboardTabsAvailable =
        dashboard?.tabs !== undefined && dashboard.tabs.length > 0;
    const [allTabsSelected, setAllTabsSelected] = useState(true);
    const [selectedTabs, setSelectedTabs] = useState<string[]>(
        dashboard?.tabs?.map((tab) => tab.uuid) || [],
    );

    const exportSelectedTabs =
        isDashboardTabsAvailable && !allTabsSelected && selectedTabs.length > 0
            ? selectedTabs
            : null;

    const hasTilesInSelectedTabs = useCallback(() => {
        if (allTabsSelected) {
            return dashboard.tiles.length > 0;
        }
        return dashboard.tiles.some((tile) =>
            selectedTabs.includes(tile.tabUuid || ''),
        );
    }, [allTabsSelected, dashboard.tiles, selectedTabs]);



    const getPreviewKey = useCallback(
        (width: string) => {
            return `${width}-${selectedTabs.join('-')}-${JSON.stringify(
                dashboardFilters,
            )}-${JSON.stringify(parameterValues)}`;
        },
        [selectedTabs, dashboardFilters, parameterValues],
    );

    const currentPreview = previewChoice
        ? previews[getPreviewKey(previewChoice)]
        : undefined;

    const getCsvOptions = useCallback(
        (): SchedulerCsvOptions => ({
            formatted: formatted === Values.FORMATTED,
            limit: limit === Limit.CUSTOM ? customLimit : limit,
            asAttachment: false,
            exportPivotedData,
            xlsxFileLayout:
                exportType === SchedulerFormat.XLSX
                    ? xlsxFileLayout
                    : undefined,
        }),
        [
            customLimit,
            exportPivotedData,
            exportType,
            formatted,
            limit,
            xlsxFileLayout,
        ],
    );

    const handleAsyncExport = useCallback(() => {
        exportDashboardContentMutation.mutate({
            dashboard,
            format: exportType,
            options:
                exportType === SchedulerFormat.IMAGE ? {} : getCsvOptions(),
            dashboardFilters,
            dateZoomGranularity,
            parameters: parameterValues,
            customViewportWidth:
                exportType === SchedulerFormat.IMAGE && previewChoice
                    ? parseInt(previewChoice)
                    : undefined,
            selectedTabs: exportSelectedTabs,
        });
        onClose();
    }, [
        dashboard,
        dashboardFilters,
        dateZoomGranularity,
        exportDashboardContentMutation,
        exportSelectedTabs,
        exportType,
        getCsvOptions,
        onClose,
        parameterValues,
        previewChoice,
    ]);

    const handleImageExport = useCallback(() => {
        if (previewChoice && previews[getPreviewKey(previewChoice)]) {
            window.open(
                previews[getPreviewKey(previewChoice)],
                '_blank',
                'noopener,noreferrer',
            );
            return;
        }

        handleAsyncExport();
    }, [getPreviewKey, handleAsyncExport, previewChoice, previews]);

    const handlePreviewClick = useCallback(async () => {
        const url = await exportPreviewMutation.mutateAsync({
            dashboard,
            customViewportWidth: previewChoice
                ? parseInt(previewChoice)
                : undefined,
            dashboardFilters,
            dateZoomGranularity,
            parameters: parameterValues,
            selectedTabs: exportSelectedTabs,
        });

        if (previewChoice) {
            const key = getPreviewKey(previewChoice);
            setPreviews((prev) => ({
                ...prev,
                [key]: url,
            }));
        }
    }, [
        dashboard,
        dashboardFilters,
        dateZoomGranularity,
        exportPreviewMutation,
        exportSelectedTabs,
        getPreviewKey,
        parameterValues,
        previewChoice,
    ]);

    const renderActions = () => {
        if (exportType === SchedulerFormat.CSV) {
            return (
                <Button
                    loading={exportDashboardContentMutation.isLoading}
                    onClick={handleAsyncExport}
                    disabled={limit === Limit.CUSTOM && customLimit < 1}
                    leftSection={<MantineIcon icon={IconCsv} />}
                > <ShuziBiText i18nKey="lightdash:ui_export_csv_8a04e4f7" /> </Button>
            );
        }

        if (exportType === SchedulerFormat.XLSX) {
            return (
                <Button
                    loading={exportDashboardContentMutation.isLoading}
                    onClick={handleAsyncExport}
                    disabled={limit === Limit.CUSTOM && customLimit < 1}
                    leftSection={<MantineIcon icon={IconFileTypeXls} />}
                > <ShuziBiText i18nKey="lightdash:ui_export_xlsx_79f49586" /> </Button>
            );
        }

        return (
            <Button
                loading={exportDashboardContentMutation.isLoading}
                onClick={handleImageExport}
                disabled={!hasTilesInSelectedTabs()}
                leftSection={
                    <MantineIcon
                        icon={previewChoice ? IconScreenshot : IconFileExport}
                    />
                }
            > <ShuziBiText i18nKey="lightdash:ui_export_dashboard_c1ef1c20" /> </Button>
        );
    };

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_export_dashboard_c1ef1c20")}
            icon={IconLayoutDashboard}
            size="xl"
            actions={renderActions()}
        >
            <Stack gap="md">
                <Stack gap="xs">
                    <Input.Label><ShuziBiText i18nKey="lightdash:ui_export_format_05d400e7" /></Input.Label>
                    <SegmentedControl
                        data={[
                            { label: shuziBiTranslate("lightdash:ui_image_04fc2b5b"), value: SchedulerFormat.IMAGE },
                            { label: shuziBiTranslate("lightdash:ui_csv_964c8c54"), value: SchedulerFormat.CSV },
                            { label: shuziBiTranslate("lightdash:ui_xlsx_0d590f74"), value: SchedulerFormat.XLSX },
                            { label: 'PPT', value: 'pptx' }, // SHUZI-PATCH
                        ]}
                        w="min-content"
                        value={exportType}
                        onChange={(value) =>
                            setExportType(
                                value as
                                    | SchedulerFormat.IMAGE
                                    | SchedulerFormat.CSV
                                    | SchedulerFormat.XLSX,
                            )
                        }
                    />
                    {exportType !== SchedulerFormat.IMAGE && exportType !== ('pptx' as never) /* SHUZI-PATCH */ && (
                        <Text fs="italic" fz="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_charts_from_the_selected_tabs_will_be_exported_as_tables_64c43ee7" /> {exportType === SchedulerFormat.XLSX &&
                            xlsxFileLayout === 'workbook'
                                ? shuziBiTranslate("lightdash:ui_in_one_workbook_3f5175bb")
                                : shuziBiTranslate("lightdash:ui_in_a_zip_file_8e660ab6")}
                        </Text>
                    )}
                </Stack>

                {exportType !== SchedulerFormat.IMAGE && exportType !== ('pptx' as never) /* SHUZI-PATCH */ && (
                    <Stack gap="xs">
                        {!!dateZoomGranularity && (
                            <Callout
                                title={shuziBiTranslate("lightdash:ui_date_zoom_is_enabled_e8ddee2e")}
                                variant="info"
                            > <ShuziBiText i18nKey="lightdash:ui_your_export_will_include_data_for_the_selected_date_zoom_granularity_2a843297" /> </Callout>
                        )}
                        <CsvFormattingOptions
                            format={exportType}
                            formatted={formatted}
                            onFormattedChange={setFormatted}
                            limit={limit}
                            onLimitChange={setLimit}
                            customLimit={customLimit}
                            onCustomLimitChange={setCustomLimit}
                            exportPivotedData={exportPivotedData}
                            onExportPivotedDataChange={setExportPivotedData}
                            xlsxFileLayout={xlsxFileLayout}
                            onXlsxFileLayoutChange={setXlsxFileLayout}
                        />
                    </Stack>
                )}

                {isDashboardTabsAvailable && dashboard.tabs.length > 1 && (
                    <Stack gap="xs">
                        <Input.Label>
                            <Group gap="xs"> <ShuziBiText i18nKey="lightdash:ui_tabs_b2f9cf5d" /> <Tooltip
                                    maw={400}
                                    label={shuziBiTranslate("lightdash:ui_when_unchecked_choose_specific_tabs_to_include_in_the_export_66c7a54b")}
                                >
                                    <MantineIcon
                                        icon={IconHelpCircle}
                                        size="md"
                                        display="inline"
                                        color="gray"
                                    />
                                </Tooltip>
                            </Group>
                        </Input.Label>
                        <Checkbox
                            size="sm"
                            label={shuziBiTranslate("lightdash:ui_include_all_tabs_e0f2a097")}
                            labelPosition="right"
                            checked={allTabsSelected}
                            onChange={(e) => {
                                setAllTabsSelected(e.target.checked);
                                if (e.target.checked) {
                                    setSelectedTabs(
                                        dashboard?.tabs?.map(
                                            (tab) => tab.uuid,
                                        ) || [],
                                    );
                                } else {
                                    const firstTabUuid =
                                        dashboard?.tabs?.[0]?.uuid;
                                    setSelectedTabs(
                                        firstTabUuid ? [firstTabUuid] : [],
                                    );
                                }
                            }}
                        />
                        {!allTabsSelected && (
                            <MultiSelect
                                placeholder={shuziBiTranslate("lightdash:ui_select_tabs_to_include_in_the_export_adcb7cf3")}
                                value={selectedTabs}
                                data={(dashboard?.tabs || []).map((tab) => ({
                                    value: tab.uuid,
                                    label: tab.name,
                                }))}
                                clearButtonProps={{
                                    style: {
                                        display:
                                            selectedTabs.length > 1
                                                ? 'block'
                                                : 'none',
                                    },
                                }}
                                clearable={selectedTabs.length > 1}
                                searchable
                                onChange={setSelectedTabs}
                                required
                                error={
                                    !hasTilesInSelectedTabs()
                                        ? 'There are no tiles in the selected tab(s)'
                                        : undefined
                                }
                            />
                        )}
                    </Stack>
                )}

                {exportType === SchedulerFormat.IMAGE && (
                    <Stack gap="xs">
                        <PreviewAndCustomizeScreenshot
                            containerWidth={gridWidth}
                            isLoading={exportPreviewMutation.isLoading}
                            previewChoice={previewChoice}
                            setPreviewChoice={setPreviewChoice}
                            onPreviewClick={handlePreviewClick}
                            currentPreview={currentPreview}
                            disabled={!hasTilesInSelectedTabs()}
                        />
                    </Stack>
                )}
            </Stack>
        </MantineModal>
    );
};
