// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type ApiErrorDetail } from '@lightdash/common';
import { Code, Stack, Text } from '@mantine/core';
import {
    IconAlertCircle,
    IconLock,
    IconMoodPuzzled,
} from '@tabler/icons-react';
import React, {
    useMemo,
    type ComponentProps,
    type FC,
    type ReactNode,
} from 'react';
import { getCandidateExploreNames } from '../../../utils/exploreSplitError';
import CodeBlock from '../CodeBlock/CodeBlock';
import SuboptimalState from '../SuboptimalState/SuboptimalState';

const DEFAULT_ERROR_PROPS: ComponentProps<typeof SuboptimalState> = {
    icon: IconAlertCircle,
    get title() { return shuziBiTranslate("lightdash:ui_unexpected_error_f088534b"); },
    get description() { return shuziBiTranslate("lightdash:ui_please_contact_support_2c4044ce"); },
};

const ErrorState: FC<{
    error?: ApiErrorDetail | null;
    hasMarginTop?: boolean;
    action?: ReactNode;
}> = ({ error, hasMarginTop = true, action }) => {
const shuziBiLocale = shuziBiUseLocale();

    const props = useMemo<ComponentProps<typeof SuboptimalState>>(() => {
        if (!error) {
            return DEFAULT_ERROR_PROPS;
        }
        try {
            const description = (
                <>
                    <Text maw={400}>{error.message}</Text>
                    {(error.sentryEventId || error.sentryTraceId) && (
                        <>
                            <Text maw={400} fw="bold"> <ShuziBiText i18nKey="lightdash:ui_contact_support_with_the_following_information_40e20f2e" /> </Text>
                            <CodeBlock
                                code={`\nError ID: ${
                                    error.sentryEventId || 'n/a'
                                }\nTrace ID: ${error.sentryTraceId || 'n/a'}`}
                                language="yaml"
                                pr="lg"
                                ta="left"
                            />
                        </>
                    )}
                </>
            );
            const candidateExploreNames = getCandidateExploreNames(error.data);
            const isExploreSplitError =
                error.statusCode === 404 &&
                typeof error.data?.exploreName === 'string' &&
                candidateExploreNames.length >= 2;
            if (isExploreSplitError) {
                return {
                    icon: IconMoodPuzzled,
                    title: shuziBiTranslate("lightdash:ui_explore_was_split_c6521524"),
                    description: (
                        <Stack gap="xs" align="center">
                            <Text maw={400}>{error.message}</Text>
                            {candidateExploreNames.map((candidate) => (
                                <Code key={candidate}>{candidate}</Code>
                            ))}
                        </Stack>
                    ),
                    action,
                };
            }
            switch (error.name) {
                case 'ForbiddenError':
                    return {
                        icon: IconLock,
                        title: shuziBiTranslate("lightdash:ui_you_need_access_45b474c1"),
                        description,
                    };
                case 'AuthorizationError':
                    return {
                        icon: IconLock,
                        title: shuziBiTranslate("lightdash:ui_authorization_error_ba1b7361"),
                        description,
                    };
                case 'NotFoundError':
                    return {
                        icon: IconMoodPuzzled,
                        title: shuziBiTranslate("lightdash:ui_not_found_70b5a349"),
                        description,
                    };
                default:
                    return {
                        ...DEFAULT_ERROR_PROPS,
                        description,
                    };
            }
        } catch {
            return DEFAULT_ERROR_PROPS;
        }
    }, [action, error, shuziBiLocale]);

    return (
        <SuboptimalState mt={hasMarginTop ? '20px' : undefined} {...props} />
    );
};

export default ErrorState;
