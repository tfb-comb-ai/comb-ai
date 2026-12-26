// @ts-nocheck

// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { FeatureFlags } from '@lightdash/common';
import {
    Group,
    Loader,
    Stack,
    Text,
    Button,
    useComputedColorScheme,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { type IDisposable, type languages } from 'monaco-editor';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useDeepCompareEffect } from 'react-use';
import { useCanCreateDataApp } from '../../../../features/apps/hooks/useCanCreateDataApp';
import { useChartTypesEnabled } from '../../../../features/chartTypes/hooks/useChartTypesEnabled';
import { chartTypeBuilderPath } from '../../../../features/chartTypes/utils/chartTypeBuilderPath';
import { useOptionalProjectRoute } from '../../../../hooks/useProjectRoute';
import { useProjectUuid } from '../../../../hooks/useProjectUuid';
import { useServerFeatureFlag } from '../../../../hooks/useServerOrClientFeatureFlag';
import { useIsInsideChartGallery } from '../../../common/ChartGallery/ChartGalleryContext';
import DocumentationHelpButton from '../../../DocumentationHelpButton';
import { isCustomVisualizationConfig } from '../../../LightdashVisualization/types';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import Editor, { type EditorProps, type Monaco } from '../../../MonacoEditor';
import { Config } from '../../common/Config';
import CustomChartTypeSection from '../../CustomChartType/CustomChartTypeSection';
import {
    useCreateProjectChartType,
    useSelectProjectChartType,
} from '../../CustomChartType/useSelectProjectChartType';
import { GenerateVizWithAi } from './components/CustomVisAi';
import { SelectTemplate } from './components/CustomVisTemplate';
import classes from './CustomVisConfig.module.css';
import { type Schema } from './types/types';

const MONACO_DEFAULT_OPTIONS: EditorProps['options'] = {
    cursorBlinking: 'smooth',
    folding: true,
    lineNumbersMinChars: 1,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    wordWrap: 'off',
    quickSuggestions: true,
    contextmenu: false,
    fixedOverflowWidgets: true,
};

const initVegaLazySchema = async () => {
    const vegaLiteSchema = await import('vega-lite/vega-lite-schema.json');

    return [
        {
            uri: 'https://lightdash.com/schemas/vega-lite-schema-custom.json',
            fileMatch: ['*'],
            schema: vegaLiteSchema.default,
        },
    ];
};

const loadMonaco = (monaco: Monaco, schemas: Schema[]) => {
    monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
        comments: 'warning',
        trailingCommas: 'warning',
        enableSchemaRequest: true,
        schemas,
        validate: true,
    });

    monaco.languages.json.jsonDefaults.setModeConfiguration({
        documentFormattingEdits: false,
        documentRangeFormattingEdits: false,
        completionItems: true,
        hovers: true,
        documentSymbols: true,
        tokens: true,
        colors: true,
        foldingRanges: true,
        diagnostics: true,
    });


    monaco.editor.defineTheme('lightdash-light', {
        base: 'vs',
        inherit: true,
        rules: [],
        colors: {},
    });
    monaco.editor.defineTheme('lightdash-dark', {
        base: 'vs-dark',
        inherit: true,
        rules: [],
        colors: {},
    });
};

const registerCustomCompletionProvider = (
    monaco: Monaco,
    language: string,
    fields: string[],
) => {
    console.debug('Loading completion provider with fields', fields);
    return monaco.languages.registerCompletionItemProvider(language, {
        provideCompletionItems: (model, position) => {
            const wordUntilPosition = model.getWordUntilPosition(position);
            const range = {
                startLineNumber: position.lineNumber,
                endLineNumber: position.lineNumber,
                startColumn: wordUntilPosition.startColumn,
                endColumn: wordUntilPosition.endColumn,
            };

            const suggestions: languages.CompletionItem[] = fields.map(
                (field) => {
                    return {
                        label: field,
                        kind: monaco.languages.CompletionItemKind.Class,
                        insertText: field,
                        range,
                    };
                },
            );

            return { suggestions };
        },
        triggerCharacters: ['$'],
    });
};

export const ConfigTabs: React.FC = memo(() => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();
    const colorScheme = useComputedColorScheme();
    const projectUuid = useProjectUuid();
    const projectRoute = useOptionalProjectRoute();
    const projectUrlIdentifier =
        projectRoute?.projectUrlIdentifier ?? projectUuid;
    const location = useLocation();
    const navigate = useNavigate();

    const isCustomConfig = isCustomVisualizationConfig(visualizationConfig);

    const [isLoading, setIsLoading] = useState(true);
    const schemas = useRef<Schema[] | null>(null);

    const chartConfig = useMemo(
        () => (isCustomConfig ? visualizationConfig.chartConfig : undefined),
        [isCustomConfig, visualizationConfig.chartConfig],
    );
    const completionProviderRef = useRef<IDisposable | null>(null);
    const monacoInstanceRef = useRef<Monaco | null>(null);

    const { fields } = useMemo(() => {
        return {
            fields: chartConfig?.fields,
        };
    }, [chartConfig]);
    useDeepCompareEffect(() => {
        if (!chartConfig || !isLoading) return;

        async function initVegaAsync() {
            schemas.current = await initVegaLazySchema();
            setIsLoading(false);
        }

        void initVegaAsync();
    }, [isLoading, chartConfig]);

    useEffect(() => {
        return () => {
            if (completionProviderRef.current) {
                console.debug(
                    'Clearning Monaco completion provider on unmount',
                );
                completionProviderRef.current.dispose();
            }
        };
    }, []);


    useEffect(() => {
        if (!monacoInstanceRef.current) return;


        if (completionProviderRef.current) {
            console.debug(
                'Refreshing Monaco completion provider with new fields',
            );
            completionProviderRef.current.dispose();
        }
        if (fields)
            completionProviderRef.current = registerCustomCompletionProvider(
                monacoInstanceRef.current,
                'json',
                fields,
            );
    }, [fields]);

    const [editorConfig, setEditorConfig] = useState<string>(
        isCustomConfig ? visualizationConfig.chartConfig.visSpec || '' : '',
    );
    const [debouncedTooltipValue] = useDebouncedValue(editorConfig, 1000);

    useEffect(() => {
        if (isLoading || !chartConfig) return;
        if (debouncedTooltipValue)
            chartConfig.setVisSpec(debouncedTooltipValue);
    }, [isLoading, debouncedTooltipValue, chartConfig]);

    const [monacoOptions, setMonacoOptions] = useState<
        EditorProps['options'] | undefined
    >();

    const { data: aiCustomVizFlag } = useServerFeatureFlag(
        FeatureFlags.AiCustomViz,
    );
    const isAiEnabled = aiCustomVizFlag?.enabled ?? false;



    const { enabled: chartTypesEnabled } = useChartTypesEnabled();

    const dataAppsEnabled =
        useServerFeatureFlag(FeatureFlags.EnableDataApps).data?.enabled ===
        true;

    const isInsideChartGallery = useIsInsideChartGallery();
    const canCreateApp = useCanCreateDataApp(projectUuid);
    const selectProjectChartType = useSelectProjectChartType();
    const createProjectChartType = useCreateProjectChartType();
    useDeepCompareEffect(() => {




        const containerId = 'monaco-overflow-container';
        let container = document.getElementById(containerId);
        if (!container) {
            const wrapper = document.createElement('div');
            wrapper.className = 'monaco-editor';
            container = document.createElement('div');
            container.id = containerId;
            wrapper.appendChild(container);
            document.getElementById('root')?.appendChild(wrapper);
        }
        setMonacoOptions({
            ...MONACO_DEFAULT_OPTIONS,
            overflowWidgetsDomNode: container,
        });
    }, [monacoOptions]);
    const { itemsMap } = useVisualizationContext();

    if (!isCustomConfig) return null;

    if (!monacoOptions || isLoading) {
        return <Loader color="gray" size="xs" />;
    }

    const { series } = visualizationConfig.chartConfig;

    const isEditorEmpty = (editorConfig || '')?.length === 0;

    return (
        <>
            <Stack>
                {chartTypesEnabled && !isInsideChartGallery && (
                    <CustomChartTypeSection
                        projectUuid={projectUuid ?? ''}
                        selected={{ kind: 'builtInVega' }}
                        selectedDataAppViz={null}


                        hasColumns
                        onSelectVega={() => {}}
                        onSelectProjectType={(picked) =>
                            selectProjectChartType(picked, itemsMap ?? {})
                        }

                        onClear={
                            dataAppsEnabled && canCreateApp
                                ? createProjectChartType
                                : null
                        }
                        onCreateNew={
                            dataAppsEnabled && canCreateApp
                                ? () =>
                                      void navigate({
                                          pathname: chartTypeBuilderPath(
                                              projectUrlIdentifier ?? '',
                                          ),
                                          search: location.search,
                                      })
                                : null
                        }
                        onBrowseGallery={() =>
                            void navigate(
                                `/projects/${projectUrlIdentifier}/chart-types`,
                            )
                        }
                    />
                )}

                <Config>
                    <Config.Section>
                        <Config.Group>
                            <Group gap={4} wrap="nowrap">
                                <Config.Heading><ShuziBiText i18nKey="lightdash:ui_vega_lite_json_6096cd05" /></Config.Heading>
                                <DocumentationHelpButton
                                    href="/docs?p=explore/chart-configuration"



                                    iconProps={{ size: 14, display: 'block' }}
                                />
                            </Group>

                            <Button.Group>
                                <SelectTemplate
                                    itemsMap={itemsMap}
                                    isCustomConfig={isCustomConfig}
                                    isEditorEmpty={isEditorEmpty}
                                    setEditorConfig={setEditorConfig}
                                />

                                {isAiEnabled && (
                                    <GenerateVizWithAi
                                        itemsMap={itemsMap}
                                        sampleResults={series.slice(0, 3)}
                                        setEditorConfig={setEditorConfig}
                                        editorConfig={editorConfig}
                                    />
                                )}
                            </Button.Group>
                        </Config.Group>
                    </Config.Section>
                </Config>
            </Stack>
            <Group
                h="calc(100vh - 300px)"
                align="top"
                mt="md"
                className={classes.editorPane}
            >

                {isEditorEmpty ? (
                    <Text
                        pos="absolute"
                        w="330px"
                        c="ldGray.5"
                        className={classes.editorPlaceholder}
                    >
                        {shuziBiTranslate("lightdash:template_dc34e5b10057")}
                    </Text>
                ) : null}

                <Editor
                    loading={<Loader color="gray" size="xs" />}
                    beforeMount={(monaco) => {
                        loadMonaco(monaco, schemas.current!);
                        monacoInstanceRef.current = monaco;


                        if (completionProviderRef.current) {
                            console.debug(
                                'Clearing Monaco completion provider on beforeMount',
                                completionProviderRef.current,
                            );
                            completionProviderRef.current.dispose();
                        }

                        if (fields)
                            completionProviderRef.current =
                                registerCustomCompletionProvider(
                                    monaco,
                                    'json',
                                    fields,
                                );
                    }}
                    defaultLanguage="json"
                    options={monacoOptions}
                    value={editorConfig}
                    onChange={(config) => {
                        setEditorConfig(config ?? '');
                    }}
                    theme={
                        colorScheme === 'dark'
                            ? 'lightdash-dark'
                            : 'lightdash-light'
                    }
                />
            </Group>
        </>
    );
});
