// @ts-nocheck

// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    Collapse,
    getDefaultZIndex,
    Group,
    Paper,
    Stack,
    Switch,
    Text,
    Tooltip,
    useMantineColorScheme,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconHelpCircle } from '@tabler/icons-react';
import { type editor, type IDisposable, type languages } from 'monaco-editor';
import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import { useDeepCompareEffect } from 'react-use';
import { AiTooltipInput } from '../../../../ee/features/ambientAi/components/tooltip';
import { useAmbientAiEnabled } from '../../../../ee/features/ambientAi/hooks/useAmbientAiEnabled';
import { getLightdashMonacoTheme } from '../../../../features/sqlRunner/utils/monaco';
import MantineIcon from '../../../common/MantineIcon';
import { isCartesianVisualizationConfig } from '../../../LightdashVisualization/types';
import { useVisualizationContext } from '../../../LightdashVisualization/useVisualizationContext';
import {
    Editor,
    type BeforeMount,
    type EditorProps,
    type Monaco,
    type OnMount,
} from '../../../MonacoEditor';
import { Config } from '../../common/Config';
import styles from './TooltipConfig.module.css';
import '../../../../styles/monaco.css';

const MONACO_DEFAULT_OPTIONS: EditorProps['options'] = {
    cursorBlinking: 'smooth',
    folding: false,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    wordWrap: 'off',
    quickSuggestions: true,
    contextmenu: false,
    automaticLayout: true,
    tabSize: 2,
    lineNumbers: 'off',
    glyphMargin: false,
    lineDecorationsWidth: 0,
    lineNumbersMinChars: 0,
    fixedOverflowWidgets: true,
};
let completionProviderDisposable: IDisposable | null = null;

type Props = {
    fields: string[];
};

const registerCustomCompletionProvider = (
    monaco: Monaco,
    language: string,
    fields: string[],
) => {
    if (completionProviderDisposable) {
        console.debug('Clearing Monaco completion provider');
        completionProviderDisposable.dispose();
    }
    completionProviderDisposable =
        monaco.languages.registerCompletionItemProvider(language, {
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
                        const textBeforeCursor = model.getValueInRange({
                            startLineNumber: position.lineNumber,
                            endLineNumber: position.lineNumber,
                            startColumn: position.column - 1,
                            endColumn: position.column,
                        });
                        const insertText =
                            textBeforeCursor === '$'
                                ? `{${field}} `
                                : `\${${field}}`;

                        return {
                            label: `${field}`,
                            kind: monaco.languages.CompletionItemKind.Class,
                            insertText,
                            range,
                        };
                    },
                );

                return { suggestions };
            },
            triggerCharacters: ['$'],
        });
};

const MONACO_LINE_HEIGHT = 19;
const MONACO_PADDING = 16;
const MAX_LINES = 10;

const calculateEditorHeight = (lineCount: number): number => {
    const lines = Math.min(lineCount || 1, MAX_LINES);
    return lines * MONACO_LINE_HEIGHT + MONACO_PADDING;
};
export const TooltipConfig: FC<Props> = ({ fields }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { visualizationConfig } = useVisualizationContext();
    const { colorScheme } = useMantineColorScheme();
    const isAmbientAiEnabled = useAmbientAiEnabled();
    const isCartesianChart =
        isCartesianVisualizationConfig(visualizationConfig);

    const [tooltipValue, setTooltipValue] = useState<string>(
        (isCartesianChart && visualizationConfig.chartConfig.tooltip) || '',
    );
    const [debouncedTooltipValue] = useDebouncedValue(tooltipValue, 1000);
    const [editorHeight, setEditorHeight] = useState<number>(
        calculateEditorHeight(1),
    );
    const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
    const disposableRef = useRef<IDisposable | null>(null);
    const prevShowRef = useRef<boolean>(
        isCartesianChart ? !!visualizationConfig.chartConfig.tooltip : false,
    );
    const tooltipValueRef = useRef<string>(
        (isCartesianChart && visualizationConfig.chartConfig.tooltip) || '',
    );

    const [show, setShow] = useState<boolean>(
        isCartesianChart ? !!visualizationConfig.chartConfig.tooltip : false,
    );


    useEffect(() => {
        tooltipValueRef.current = tooltipValue;
    }, [tooltipValue]);


    useEffect(() => {
        if (!isCartesianChart) return;

        const { setTooltip } = visualizationConfig.chartConfig;


        if (prevShowRef.current !== show) {
            if (show) {

                setTooltip(tooltipValueRef.current);
            } else {

                setTooltip('');
            }
            prevShowRef.current = show;
        } else if (show) {

            setTooltip(debouncedTooltipValue);
        }
    }, [
        isCartesianChart,
        show,
        debouncedTooltipValue,
        visualizationConfig.chartConfig,
    ]);

    const handleEditorOnChange = (value: string | undefined) => {
        setTooltipValue(value ?? '');

        const lineCount = (value ?? '').split('\n').length;
        setEditorHeight(calculateEditorHeight(lineCount));
    };

    const handleAiApply = useCallback((html: string) => {
        setTooltipValue(html);

        const lineCount = html.split('\n').length;
        setEditorHeight(calculateEditorHeight(lineCount));
    }, []);
    const [monacoOptions, setMonacoOptions] = useState<
        EditorProps['options'] | undefined
    >();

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

    const beforeMount: BeforeMount = useCallback(
        (monaco) => {
            registerCustomCompletionProvider(monaco, 'html', fields);


            const lightTheme = getLightdashMonacoTheme('light');
            const darkTheme = getLightdashMonacoTheme('dark');


            monaco.editor.defineTheme('lightdash-light', {
                base: 'vs',
                inherit: true,
                rules: [],
                colors: {
                    ...lightTheme.colors,
                },
            });
            monaco.editor.defineTheme('lightdash-dark', {
                base: 'vs-dark',
                inherit: true,
                rules: [],
                colors: {
                    ...darkTheme.colors,
                },
            });
        },
        [fields],
    );

    const onMount: OnMount = useCallback((editor) => {
        editorRef.current = editor;

        const model = editor.getModel();
        if (model) {
            const lineCount = model.getLineCount();
            setEditorHeight(calculateEditorHeight(lineCount));

            disposableRef.current = model.onDidChangeContent(() => {
                const newLineCount = model.getLineCount();
                setEditorHeight(calculateEditorHeight(newLineCount));
            });
        }
    }, []);

    useEffect(() => {
        return () => {
            disposableRef.current?.dispose();
        };
    }, []);

    if (!monacoOptions) return null;
    return (
        <Stack gap="xs">
            <Group gap="xs" align="center">
                <Config.Label><ShuziBiText i18nKey="lightdash:ui_custom_f22813ad" /></Config.Label>
                <Tooltip
                    maw={350}
                    label={shuziBiTranslate("lightdash:ui_use_this_input_to_enhance_chart_tooltips_with_additional_content_you_can_incorporate_html_code_and_include_dynamic_values_using_the_format_variable_name_click_here_to_read_more_about_this_on_our_docs_506496f3")}
                >
                    <MantineIcon
                        onClick={() => {
                            window.open(
                                "/docs?p=explore/chart-configuration",
                                '_blank',
                                'noopener,noreferrer',
                            );
                        }}
                        icon={IconHelpCircle}
                        size="md"
                        display="inline"
                        color="ldGray.5"
                        className={styles.helpIcon}
                    />
                </Tooltip>
                <Switch
                    size="xs"
                    checked={show}
                    onChange={() => setShow(!show)}
                />
            </Group>

            <Collapse expanded={show}>


                <Paper
                    className={styles.editorWrapper}
                    radius="md"
                    pos="relative"
                >
                    {tooltipValue?.length === 0 ? (
                        <Text
                            ml="sm"
                            pos="absolute"
                            w="400px"
                            c="ldGray.5"
                            fz="xs"
                            className={styles.placeholderText}
                            style={{
                                zIndex: getDefaultZIndex('overlay'),
                            }}
                        >
                            {`- Total orders: \${orders_total_amount}`}
                        </Text>
                    ) : null}
                    <Editor
                        beforeMount={beforeMount}
                        onMount={onMount}
                        value={tooltipValue}
                        options={monacoOptions}
                        onChange={handleEditorOnChange}
                        language={'html'}
                        height={`${editorHeight}px`}
                        width="100%"
                        theme={
                            colorScheme === 'dark'
                                ? 'lightdash-dark'
                                : 'lightdash-light'
                        }
                        wrapperProps={{
                            id: 'tooltip-editor-wrapper',
                        }}
                    />

                    {isAmbientAiEnabled && (
                        <AiTooltipInput
                            fields={fields}
                            currentHtml={tooltipValue || undefined}
                            onApply={handleAiApply}
                        />
                    )}
                </Paper>
            </Collapse>
        </Stack>
    );
};
