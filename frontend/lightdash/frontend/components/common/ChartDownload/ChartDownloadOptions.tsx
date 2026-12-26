// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { assertUnreachable } from '@lightdash/common';
import {
    ActionIcon,
    Button,
    Group,
    SegmentedControl,
    Select,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import { IconCheck, IconCopy, IconDownload } from '@tabler/icons-react';
import { type PieSeriesOption } from 'echarts';
import React, { useCallback, useState } from 'react';
import useToaster from '../../../hooks/toaster/useToaster';
import { copyImageToClipboard } from '../../../utils/copyImageToClipboard';
import {
    type EChartsInstance,
    type EChartsOption,
} from '../../EChartsReactWrapper';
import MantineIcon from '../MantineIcon';
import {
    base64SvgToBase64Image,
    downloadImage,
    downloadJson,
    downloadPdf,
    DownloadType,
} from './chartDownloadUtils';

type DownloadOptions = {
    getChartInstance: () => EChartsInstance;
    chartName?: string;
    unavailableOptions?: DownloadType[];
};

type OptionsWorkaround =
    | {
          needsWorkaround: false;
          originalOptions: undefined;
          updatedOptions: undefined;
      }
    | {
          needsWorkaround: true;
          originalOptions: EChartsOption;
          updatedOptions: EChartsOption;
      };


const getOptionsWorkaround = (
    chartInstance: EChartsInstance,
): OptionsWorkaround => {
    const originalOptions = chartInstance.getOption() as EChartsOption;

    const isPieSeries = (series: unknown): series is PieSeriesOption => {
        return (
            typeof series === 'object' &&
            series !== null &&
            'type' in series &&
            series.type === 'pie'
        );
    };

    const needsWorkaround =
        originalOptions.series?.some(
            (series: unknown) =>
                isPieSeries(series) &&
                series.data?.some(
                    (item) =>
                        typeof item === 'object' &&
                        'label' in item &&
                        typeof item.label === 'object' &&
                        item.label?.show === true &&
                        item.label?.position === 'inside',
                ),
        ) ?? false;

    const updatedOptions: EChartsOption = needsWorkaround
        ? {
              ...originalOptions,
              series: originalOptions.series?.map((series: unknown) => {
                  if (isPieSeries(series)) {
                      return {
                          ...series,
                          data: series.data?.map((item) => {

                              if (
                                  typeof item === 'object' &&
                                  item !== null &&
                                  !Array.isArray(item)
                              ) {
                                  return {
                                      ...item,
                                      label: {
                                          ...item.label,
                                          show: false,
                                      },
                                  };
                              }

                              return item;
                          }),
                      };
                  }
                  return series;
              }),
          }
        : undefined;

    return {
        needsWorkaround,
        originalOptions,
        updatedOptions,
    };
};

const ChartDownloadOptions: React.FC<DownloadOptions> = ({
    getChartInstance,
    chartName,
    unavailableOptions,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [isCopied, setIsCopied] = useState(false);
    const [type, setType] = useState<DownloadType>(DownloadType.PNG);
    const { showToastError } = useToaster();
    const [isBackgroundTransparent, setIsBackgroundTransparent] =
        useState(false);

    const onDownload = useCallback(async () => {
        const chartInstance = getChartInstance();
        if (!chartInstance) {
            showToastError({ title: shuziBiTranslate("lightdash:ui_unable_to_download_chart_image_9d2c13a7") });
            return;
        }
        const { needsWorkaround, updatedOptions, originalOptions } =
            getOptionsWorkaround(chartInstance);


        if (needsWorkaround) {
            chartInstance.setOption(updatedOptions);
        }

        try {
            const svgBase64 = chartInstance.getDataURL();
            const width = chartInstance.getWidth();
            const height = chartInstance.getHeight();

            switch (type) {
                case DownloadType.PDF:
                    downloadPdf(
                        await base64SvgToBase64Image(svgBase64, width),
                        width,
                        height,
                        chartName,
                    );
                    break;
                case DownloadType.SVG:
                    downloadImage(svgBase64, chartName);
                    break;
                case DownloadType.JPEG:
                    downloadImage(
                        await base64SvgToBase64Image(svgBase64, width, 'jpeg'),
                        chartName,
                    );
                    break;
                case DownloadType.PNG:
                    downloadImage(
                        await base64SvgToBase64Image(
                            svgBase64,
                            width,
                            'png',
                            isBackgroundTransparent,
                        ),
                        chartName,
                    );
                    break;
                case DownloadType.JSON:
                    downloadJson(chartInstance.getOption());
                    break;
                default: {
                    assertUnreachable(
                        type,
                        `Unexpected download type: ${type}`,
                    );
                }
            }
        } catch (e) {
            console.error(`Unable to download ${type} from chart`, e);
            showToastError({ title: shuziBiTranslate("lightdash:ui_unable_to_download_chart_image_9d2c13a7") });
        } finally {

            if (needsWorkaround) {
                chartInstance.setOption(originalOptions);
            }
        }
    }, [
        getChartInstance,
        chartName,
        type,
        isBackgroundTransparent,
        showToastError,
    , shuziBiLocale]);

    const onCopyToClipboard = useCallback(async () => {
        const chartInstance = getChartInstance();
        if (!chartInstance) {
            showToastError({ title: shuziBiTranslate("lightdash:ui_unable_to_copy_chart_image_75236289") });
            return;
        }

        try {
            const svgBase64 = chartInstance.getDataURL();
            const width = chartInstance.getWidth();
            const base64Image = await base64SvgToBase64Image(
                svgBase64,
                width,
                'png',
                isBackgroundTransparent,
            );
            await copyImageToClipboard(base64Image);

            setIsCopied(true);
            setTimeout(() => {
                setIsCopied(false);
            }, 1000);
        } catch (e) {
            console.error('Unable to copy chart to clipboard:', e);
            showToastError({ title: shuziBiTranslate("lightdash:ui_unable_to_copy_chart_image_75236289") });
        }
    }, [getChartInstance, isBackgroundTransparent, showToastError, shuziBiLocale]);

    return (
        <Stack>
            <Text fw={500}><ShuziBiText i18nKey="lightdash:ui_options_1f88c31b" /></Text>
            <Select
                size="xs"
                id="download-type"
                value={type}
                onChange={(value) => setType(value as DownloadType)}
                allowDeselect={false}
                comboboxProps={{ withinPortal: false }}
                data={Object.values(DownloadType)
                    .filter(
                        (downloadType) =>
                            !unavailableOptions?.includes(downloadType),
                    )
                    .map((downloadType) => ({
                        value: downloadType,
                        label: downloadType,
                    }))}
            />
            {type === DownloadType.PNG && (
                <SegmentedControl
                    size="xs"
                    id="background-transparency"
                    value={isBackgroundTransparent ? 'Transparent' : 'Opaque'}
                    onChange={(value) =>
                        setIsBackgroundTransparent(value === 'Transparent')
                    }
                    data={[
                        { value: 'Opaque', label: shuziBiTranslate("lightdash:ui_opaque_0f2773b0") },
                        { value: 'Transparent', label: shuziBiTranslate("lightdash:ui_transparent_8ee966db") },
                    ]}
                />
            )}
            <Group gap="xs" justify="flex-end">
                <Tooltip
                    color={isCopied ? 'teal' : undefined}
                    label={isCopied ? 'Copied!' : shuziBiTranslate("lightdash:ui_copy_to_clipboard_436cf3b1")}
                >
                    <ActionIcon
                        size="md"
                        onClick={onCopyToClipboard}
                        variant="default"
                    >
                        <MantineIcon
                            color={isCopied ? 'teal' : undefined}
                            icon={isCopied ? IconCheck : IconCopy}
                        />
                    </ActionIcon>
                </Tooltip>
                <Button
                    size="xs"
                    leftSection={<MantineIcon icon={IconDownload} />}
                    onClick={onDownload}
                > <ShuziBiText i18nKey="lightdash:ui_download_816ce026" /> </Button>
            </Group>
        </Stack>
    );
};

export default ChartDownloadOptions;
