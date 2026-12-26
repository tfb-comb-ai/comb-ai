// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type Explore, type MetricQuery } from '@lightdash/common';
import { ActionIcon, Box } from '@mantine/core';
import { IconArrowUp, IconSparkles, IconX } from '@tabler/icons-react';
import { type Editor } from '@tiptap/react';
import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import MantineIcon from '../../../../components/common/MantineIcon';
import { AiPromptEditor } from '../../../../ee/features/ambientAi/components/tableCalculation/components/AiPromptInput';
import { AiSlot } from '../../../../ee/features/ambientAi/components/tableCalculation/components/AiSlot/AiSlot';
import styles from './ImproveWithAiSlot.module.css';

type Props = {
    explore: Explore | undefined;
    metricQuery: MetricQuery;
    currentFormula: string;
    isGenerating: boolean;
    onSubmit: (prompt: string) => void;
};

export const ImproveWithAiSlot: FC<Props> = ({
    explore,
    metricQuery,
    currentFormula,
    isGenerating,
    onSubmit,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [opened, setOpened] = useState(false);
    const [shouldClearEditor, setShouldClearEditor] = useState(false);
    const editorRef = useRef<Editor | null>(null);

    const handleEditorUpdate = useCallback((editor: Editor | null) => {
        editorRef.current = editor;
    }, []);

    const handleEditorCleared = useCallback(() => {
        setShouldClearEditor(false);
    }, []);

    const close = useCallback(() => setOpened(false), []);
    const open = useCallback(() => setOpened(true), []);

    const submit = useCallback(
        (text: string) => {
            if (!text.trim()) return;
            onSubmit(text);
            setShouldClearEditor(true);
            close();
        },
        [onSubmit, close],
    );

    const handleArrowClick = useCallback(() => {
        const text = editorRef.current?.getText() ?? '';
        if (text.trim()) submit(text);
    }, [submit]);

    useEffect(() => {
        if (!opened) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close();
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [opened, close]);

    const triggerDisabled = !currentFormula || isGenerating;

    if (!opened) {
        return (
            <button
                type="button"
                className={styles.trigger}
                onClick={open}
                aria-label={shuziBiTranslate("lightdash:ui_improve_with_ai_dfda2ab0")}
                disabled={triggerDisabled}
            >
                <MantineIcon icon={IconSparkles} size="xs" /> <ShuziBiText i18nKey="lightdash:ui_improve_with_ai_dfda2ab0" /> </button>
        );
    }

    return (
        <AiSlot
            icon={IconSparkles}
            iconColor="indigo.4"
            title={shuziBiTranslate("lightdash:ui_describe_the_change_30570380")}
            rightSlot={
                <ActionIcon
                    size="xs"
                    onClick={close}
                    aria-label={shuziBiTranslate("lightdash:ui_close_ai_prompt_5d5f53a7")}
                >
                    <MantineIcon icon={IconX} size="sm" />
                </ActionIcon>
            }
        >
            <Box className={styles.editorContainer}>
                <AiPromptEditor
                    explore={explore}
                    metricQuery={metricQuery}
                    onUpdate={handleEditorUpdate}
                    onSubmit={submit}
                    shouldClear={shouldClearEditor}
                    onCleared={handleEditorCleared}
                    disabled={isGenerating}
                />
                <ActionIcon
                    size="sm"
                    radius="xl"
                    onClick={handleArrowClick}
                    disabled={isGenerating}
                    loading={isGenerating}
                    className={styles.generateButton}
                    aria-label={shuziBiTranslate("lightdash:ui_submit_389db675")}
                >
                    <MantineIcon
                        icon={IconArrowUp}
                        color="ldGray.0"
                        size={16}
                        stroke={2}
                    />
                </ActionIcon>
            </Box>
        </AiSlot>
    );
};
