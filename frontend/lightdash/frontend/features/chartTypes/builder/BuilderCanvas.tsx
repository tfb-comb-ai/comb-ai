// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ECHARTS_DEFAULT_COLORS,
    type DataAppVizContext,
} from '@lightdash/common';
import { Box, Divider, Stack, Text, Title } from '@mantine/core';
import { type FC, type ReactNode, type RefObject } from 'react';
import { useResolvedColorPalette } from '../../../hooks/appearance/useResolvedColorPalette';
import { type AppIframePreviewHandle } from '../../apps/AppIframePreview';
import AppPreview from '../../apps/components/AppPreview';
import { type SdkManifest } from '../../apps/hooks/useAppSdkBridge';
import classes from './BuilderCanvas.module.css';
import { type BuilderPromptExamples as ExamplePromptOverrides } from './builderExamplePrompts';
import BuilderPromptExamples from './BuilderPromptExamples';
import { type SavedChartSourceControls } from './savedChartSource';
import SavedChartSourceCard from './SavedChartSourceCard';

type Props = {
    projectUuid: string;

    appUuid: string | null;

    previewVersion: number | null;
    isBuilding: boolean;

    failureMessage: string | null;

    isClarifyRoundOpen: boolean;

    clarifierUnavailable: boolean;

    previewContext: DataAppVizContext | null;

    configurePanel: ReactNode;


    onPickExample: ((prompt: string) => void) | null;
    onSdkManifest: (manifest: SdkManifest) => void;

    syncPreviewUrlState: boolean;
    elementPickerProps: {
        inspectorEnabled: boolean;
        onElementSelected: (event: { label: string }) => void;
        onInspectorAvailabilityChange: (available: boolean) => void;
        onInspectorCancelled: () => void;
    };
    previewRef: RefObject<AppIframePreviewHandle | null>;
    onScreenshotAvailabilityChange: (available: boolean) => void;

    savedChartSource?: SavedChartSourceControls | null;

    examplePrompts?: ExamplePromptOverrides | null;
};



const SKELETON_BARS = [
    { x: 8, y: 34, height: 26 },
    { x: 34, y: 16, height: 44 },
    { x: 60, y: 25, height: 35 },
    { x: 86, y: 2, height: 58 },
    { x: 112, y: 19, height: 41 },
    { x: 138, y: 10, height: 50 },
];




const SkeletonBars: FC<{ projectUuid: string }> = ({ projectUuid }) => {
    const palette = useResolvedColorPalette(projectUuid);
    const color = (palette.length > 0 ? palette : ECHARTS_DEFAULT_COLORS)[0];

    return (
        <svg viewBox="0 0 160 64" className={classes.skeleton} aria-hidden>
            {SKELETON_BARS.map((bar) => (
                <rect
                    key={bar.x}
                    {...bar}
                    width="20"
                    rx="3"
                    fill={color}
                    className={classes.skeletonBar}
                />
            ))}
        </svg>
    );
};







const BuilderCanvas: FC<Props> = ({
    projectUuid,
    appUuid,
    previewVersion,
    isBuilding,
    failureMessage,
    isClarifyRoundOpen,
    clarifierUnavailable,
    previewContext,
    configurePanel,
    onPickExample,
    onSdkManifest,
    syncPreviewUrlState,
    elementPickerProps,
    previewRef,
    onScreenshotAvailabilityChange,
    savedChartSource = null,
    examplePrompts = null,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const attachedChart = savedChartSource?.attached ?? null;
    const hasPreview = appUuid !== null && previewVersion !== null;
    const isFirstBuild = isBuilding && !hasPreview;

    return (
        <Box className={classes.canvas}>
            {hasPreview ? (
                <Box
                    className={classes.card}
                    data-dimmed={isBuilding}
                    inert={isBuilding}
                >
                    <Box className={classes.preview}>
                        <Box className={classes.previewFrame}>
                            <AppPreview
                                ref={previewRef}
                                projectUuid={projectUuid}
                                appUuid={appUuid}
                                version={previewVersion}
                                refreshKey={0}
                                dataAppVizContext={previewContext ?? undefined}
                                dataAppVizMode
                                {...elementPickerProps}
                                onScreenshotAvailabilityChange={
                                    onScreenshotAvailabilityChange
                                }
                                onSdkManifest={onSdkManifest}
                                urlStateSync={syncPreviewUrlState}
                            />
                        </Box>
                    </Box>
                    {configurePanel && (
                        <Box className={classes.configurePanel}>
                            {configurePanel}
                        </Box>
                    )}
                </Box>
            ) : isFirstBuild ? (
                <Stack gap="xl" align="center">
                    <SkeletonBars projectUuid={projectUuid} />
                    <Stack gap={4} align="center">
                        <Text size="md" fw={600} c="ldGray.8"> <ShuziBiText i18nKey="lightdash:ui_building_your_chart_type_9c39007e" /> </Text>
                        {clarifierUnavailable && (
                            <Text fz="xs" c="dimmed" ta="center" maw={340}> <ShuziBiText i18nKey="lightdash:ui_couldn_t_reach_the_clarifier_so_this_is_building_from_your_prompt_as_written_3eede8b5" /> </Text>
                        )}
                    </Stack>
                </Stack>
            ) : failureMessage !== null ? (
                <Stack gap="xs" align="center">
                    <Text size="md" fw={600} c="ldGray.8"> <ShuziBiText i18nKey="lightdash:ui_the_build_failed_ae882846" /> </Text>
                    <Text fz="xs" c="dimmed" maw={400} ta="center" lh={1.5}>
                        {failureMessage}
                    </Text>
                    <Text fz="xs" c="dimmed" ta="center"> <ShuziBiText i18nKey="lightdash:ui_ask_for_a_change_below_to_try_again_d7698fbf" /> </Text>
                </Stack>
            ) : (
                <Stack
                    gap="xl"
                    align="center"
                    className={isClarifyRoundOpen ? classes.quiet : undefined}
                    inert={isClarifyRoundOpen}
                >
                    <Stack gap="xs" align="center">
                        <Title order={1} size="md" fw={600} c="ldGray.8"> <ShuziBiText i18nKey="lightdash:ui_create_with_chart_studio_3cb2ace5" /> </Title>
                        <Text fz="xs" c="dimmed" maw={400} ta="center" lh={1.5}>
                            {attachedChart
                                ? 'Describe the chart you want. The examples below use fields from your saved chart.'
                                : 'Describe the chart you’ve always wanted, or start from an example.'}
                        </Text>
                    </Stack>
                    {attachedChart && savedChartSource && (
                        <SavedChartSourceCard source={savedChartSource} />
                    )}
                    {onPickExample && (
                        <BuilderPromptExamples
                            projectUuid={projectUuid}
                            onPick={onPickExample}
                            prompts={examplePrompts}
                        />
                    )}
                    {savedChartSource && !attachedChart && (
                        <>
                            <Divider
                                className={classes.sourceDivider}
                                label={shuziBiTranslate("lightdash:ui_or_start_from_your_data_5b141738")}
                                labelPosition="center"
                            />
                            <SavedChartSourceCard source={savedChartSource} />
                        </>
                    )}
                </Stack>
            )}
        </Box>
    );
};

export default BuilderCanvas;
