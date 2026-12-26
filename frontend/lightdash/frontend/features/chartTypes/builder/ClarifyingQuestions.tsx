// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ActionIcon,
    Anchor,
    Box,
    Button,
    Group,
    Text,
    Tooltip,
} from '@mantine/core';
import { IconPencil, IconSparkles } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../../../components/common/MantineIcon';
import ClarificationQuestionList from '../../apps/components/ClarificationQuestionList';
import classes from './ClarifyingQuestions.module.css';

type Props = {

    prompt: string;
    questions: string[];
    answers: string[];
    onAnswer: (index: number, value: string) => void;

    onEditPrompt: () => void;
    onSkip: () => void;
    onBuild: () => void;
};



const ClarifyingQuestions: FC<Props> = ({
    prompt,
    questions,
    answers,
    onAnswer,
    onEditPrompt,
    onSkip,
    onBuild,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const answeredCount = answers.filter(
        (answer) => answer.trim().length > 0,
    ).length;

    return (
        <Box
            className={classes.sheet}
            role="group"
            aria-label={shuziBiTranslate("lightdash:ui_questions_before_building_34200a94")}
        >
            <Box className={classes.sheetHeader}>
                <MantineIcon icon={IconSparkles} size={14} color="dimmed" />
                <Text
                    className={classes.sheetPrompt}
                    fz="xs"
                    c="ldGray.8"
                    fw={500}
                    lineClamp={1}
                >
                    {prompt}
                </Text>
                <Tooltip label={shuziBiTranslate("lightdash:ui_edit_the_prompt_instead_4d9c5e2d")}>
                    <ActionIcon
                        color="ldGray"
                        size="xs"
                        aria-label={shuziBiTranslate("lightdash:ui_edit_the_prompt_instead_4d9c5e2d")}
                        onClick={onEditPrompt}
                    >
                        <MantineIcon icon={IconPencil} size={13} />
                    </ActionIcon>
                </Tooltip>
            </Box>
            <ClarificationQuestionList
                questions={questions}
                answers={answers}
                onAnswer={onAnswer}
            />
            <Group gap="xs" justify="flex-end" align="center">
                <Anchor
                    className={classes.skipLink}
                    component="button"
                    type="button"
                    size="xs"
                    c="dimmed"
                    fw={500}
                    onClick={onSkip}
                > <ShuziBiText i18nKey="lightdash:ui_skip_and_build_anyway_64bf099b" /> </Anchor>
                <Text fz="xs" c="dimmed">
                    {answeredCount} <ShuziBiText i18nKey="lightdash:ui_of_076da1fa" /> {questions.length} <ShuziBiText i18nKey="lightdash:ui_answered_6d768ae8" /> </Text>
                <Button size="xs" onClick={onBuild}> <ShuziBiText i18nKey="lightdash:ui_build_7c61dddf" /> </Button>
            </Group>
        </Box>
    );
};

export default ClarifyingQuestions;
