// @ts-nocheck

// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import type {
    ApiError,
    GeneratedFormulaTableCalculation,
} from '@lightdash/common';
import {
    Alert,
    Anchor,
    Box,
    Button,
    Flex,
    ScrollArea,
    Text,
    useMantineTheme,
} from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { IconAlertCircle, IconSparkles, IconWand } from '@tabler/icons-react';
import { useCallback, type CSSProperties, type FC } from 'react';
import AceEditor, { type IAceEditorProps } from 'react-ace';
import MantineIcon from '../../../components/common/MantineIcon';
import { SqlEditorActions } from '../../../components/SqlRunner/SqlEditorActions';
import {
    AiSlot,
    AiTableCalculationInputBody,
} from '../../../ee/features/ambientAi/components/tableCalculation';
import { useAmbientAiEnabled } from '../../../ee/features/ambientAi/hooks/useAmbientAiEnabled';
import { useEditorTheme } from '../../../hooks/useEditorTheme';
import { useTableCalculationAceEditorCompleter } from '../../../hooks/useExplorerAceEditorCompleter';
import { type TableCalculationForm } from '../types';
import FormulaConversionPreviewBody from './FormulaConversionPreview';
import 'ace-builds/src-noconflict/mode-sql';
import 'ace-builds/src-noconflict/theme-github';
import 'ace-builds/src-noconflict/theme-tomorrow_night';
import classes from './SqlForm.module.css';

const SQL_PLACEHOLDER = '${table_name.field_name} + ${table_name.metric_name}';
const SOFT_WRAP_LOCAL_STORAGE_KEY = 'lightdash-sql-form-soft-wrap';

export type SqlFormConversionState = {
    isLoading: boolean;
    error: ApiError | null;
    result: GeneratedFormulaTableCalculation | null;
    onApply: () => void;
    onDiscard: () => void;
    onRetry: () => void;
};

type Props = {
    form: TableCalculationForm;
    isFullScreen: boolean;
    focusOnRender?: boolean;
    onCmdEnter?: () => void;
    onAiApplied?: () => void;
    readOnly?: boolean;





    conversionState?: SqlFormConversionState;
};

type SqlEditorProps = IAceEditorProps & {
    isFullScreen: boolean;
    gutterBackgroundColor: string;
};

type SqlEditorStyle = CSSProperties & {
    '--ace-gutter-background': string;
};

export const SqlEditor: FC<SqlEditorProps> = ({
    isFullScreen,
    gutterBackgroundColor,
    className,
    style,
    width = '100%',
    ...props
}) => (
    <AceEditor
        className={[
            classes.sqlEditor,
            isFullScreen ? classes.sqlEditorFullScreen : undefined,
            className,
        ]
            .filter(Boolean)
            .join(' ')}
        style={
            {
                '--ace-gutter-background': gutterBackgroundColor,
                ...style,
            } as SqlEditorStyle
        }
        width={width}
        {...props}
    />
);

export const SqlForm: FC<Props> = ({
    form,
    isFullScreen,
    focusOnRender = false,
    onCmdEnter,
    onAiApplied,
    readOnly = false,
    conversionState,
}) => {
    const theme = useMantineTheme();
    const { ace: aceTheme } = useEditorTheme();
    const [isSoftWrapEnabled, setSoftWrapEnabled] = useLocalStorage({
        key: SOFT_WRAP_LOCAL_STORAGE_KEY,
        defaultValue: true,
    });

    const { setAceEditor } = useTableCalculationAceEditorCompleter();
    const isAmbientAiEnabled = useAmbientAiEnabled();

    const handleEditorLoad = useCallback(
        (editor: any) => {
            setAceEditor(editor);
            editor.commands.addCommand({
                name: 'executeCmdEnter',
                bindKey: { win: 'Ctrl-Enter', mac: 'Cmd-Enter' },
                exec: () => {
                    if (onCmdEnter) {
                        onCmdEnter();
                    }
                },
            });
            if (focusOnRender) {
                setTimeout(() => {
                    editor.focus();
                    editor.navigateFileEnd();
                }, 0);
            }
        },
        [setAceEditor, onCmdEnter, focusOnRender],
    );

    const handleToggleSoftWrap = useCallback(() => {
        setSoftWrapEnabled(!isSoftWrapEnabled);
    }, [isSoftWrapEnabled, setSoftWrapEnabled]);



    const slotIcon = conversionState
        ? conversionState.error
            ? IconAlertCircle
            : IconWand
        : IconSparkles;
    const slotIconColor = conversionState
        ? conversionState.error
            ? 'red'
            : 'indigo'
        : 'indigo.4';
    const slotTitle = conversionState
        ? conversionState.error
            ? "Couldn't convert to formula"
            : conversionState.isLoading
              ? 'Generating suggestion…'
              : 'Suggested formula'
        : 'Generate and improve your table calculation with AI';

    const slotRightSlot = conversionState ? (
        conversionState.error ? (
            <>
                <Button
                    variant="subtle"
                    color="gray"
                    size="compact-xs"
                    onClick={conversionState.onDiscard}
                > <ShuziBiText i18nKey="lightdash:ui_dismiss_fff59f5b" /> </Button>
                <Button size="compact-xs" onClick={conversionState.onRetry}> <ShuziBiText i18nKey="lightdash:native_filters_autocomplete_error_tryAgain" /> </Button>
            </>
        ) : (
            <>
                <Button
                    variant="subtle"
                    color="gray"
                    size="compact-xs"
                    onClick={conversionState.onDiscard}
                    disabled={conversionState.isLoading}
                > <ShuziBiText i18nKey="lightdash:ui_discard_8bf10d56" /> </Button>
                <Button
                    size="compact-xs"
                    onClick={conversionState.onApply}
                    disabled={
                        conversionState.isLoading || !conversionState.result
                    }
                > <ShuziBiText i18nKey="lightdash:native_filters_apply" /> </Button>
            </>
        )
    ) : undefined;

    return (
        <Flex direction="column" h="100%">
            <ScrollArea
                flex={1}
                className={conversionState ? classes.editorBlurred : undefined}
            >
                <SqlEditor
                    mode="sql"
                    theme={aceTheme}
                    width="100%"
                    placeholder={SQL_PLACEHOLDER}
                    maxLines={Infinity}
                    minLines={isFullScreen ? 40 : 8}
                    setOptions={{
                        autoScrollEditorIntoView: true,
                    }}
                    style={{ zIndex: 0 }}
                    onLoad={handleEditorLoad}
                    enableLiveAutocompletion={!readOnly}
                    enableBasicAutocompletion={!readOnly}
                    showPrintMargin={false}
                    isFullScreen={isFullScreen}
                    wrapEnabled={isSoftWrapEnabled}
                    gutterBackgroundColor={theme.colors.ldGray[1]}
                    readOnly={readOnly}
                    {...form.getInputProps('sql')}
                />
                <SqlEditorActions
                    isSoftWrapEnabled={isSoftWrapEnabled}
                    onToggleSoftWrap={handleToggleSoftWrap}
                    clipboardContent={form.values.sql}
                />
            </ScrollArea>

            <Box flex="0 0 auto">
                {readOnly && !conversionState ? null : !isAmbientAiEnabled ? (
                    <Alert
                        radius={0}
                        icon={<MantineIcon icon={IconSparkles} />}
                        title={
                            <Text fz="xs"> <ShuziBiText i18nKey="lightdash:ui_need_inspiration_a8b325ea" />{' '}
                                <Anchor
                                    inherit
                                    target="_blank"
                                    href="/docs?p=explore/table-calculations"
                                    rel="noreferrer"
                                > <ShuziBiText i18nKey="lightdash:ui_check_out_our_templates_b6c58480" /> </Anchor>
                            </Text>
                        }
                        color="violet"
                        styles={{
                            root: {
                                paddingBottom: theme.spacing.sm,
                                paddingTop: theme.spacing.sm,
                            },
                            wrapper: {
                                alignItems: 'center',
                            },
                        }}
                    />
                ) : (
                    <AiSlot
                        icon={slotIcon}
                        iconColor={slotIconColor}
                        title={slotTitle}
                        rightSlot={slotRightSlot}
                    >
                        {conversionState ? (
                            <FormulaConversionPreviewBody
                                isLoading={conversionState.isLoading}
                                error={conversionState.error}
                                result={conversionState.result}
                            />
                        ) : (
                            <AiTableCalculationInputBody
                                currentSql={form.values.sql || undefined}
                                onApply={(result) => {
                                    form.setFieldValue('sql', result.sql);
                                    form.setFieldValue(
                                        'name',
                                        result.displayName,
                                    );
                                    if (result.type) {
                                        form.setFieldValue('type', result.type);
                                    }
                                    if (result.format) {
                                        form.setFieldValue(
                                            'format',
                                            result.format,
                                        );
                                    }
                                    onAiApplied?.();
                                }}
                            />
                        )}
                    </AiSlot>
                )}
            </Box>
        </Flex>
    );
};
