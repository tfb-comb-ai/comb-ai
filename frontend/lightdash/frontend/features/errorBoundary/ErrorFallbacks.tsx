// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Box, Button, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconRefresh } from '@tabler/icons-react';
import { type FC } from 'react';
import CodeBlock from '../../components/common/CodeBlock/CodeBlock';
import SuboptimalState from '../../components/common/SuboptimalState/SuboptimalState';
import { triggerChunkErrorReload } from '../chunkErrorHandler';
import classes from './ErrorFallbacks.module.css';





export const ChunkErrorFallback: FC = () => { const shuziBiLocale = shuziBiUseLocale(); return (
    <SuboptimalState
        icon={IconAlertCircle}
        title={shuziBiTranslate("lightdash:ui_application_update_required_c07c2fd7")}
        description={
            <Box>
                <Text mb="xs"> <ShuziBiText i18nKey="lightdash:ui_a_new_version_of_lightdash_is_available_please_refresh_your_browser_to_load_the_latest_version_0fa8facb" /> </Text>
                <Text size="sm" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_if_this_persists_after_refreshing_try_clearing_your_browser_cache_or_opening_in_an_incognito_window_95642562" /> </Text>
            </Box>
        }
        action={
            <Button
                variant="default"
                size="xs"
                leftSection={<IconRefresh size={16} />}
                onClick={triggerChunkErrorReload}
            > <ShuziBiText i18nKey="lightdash:ui_refresh_page_dd190884" /> </Button>
        }
    />
); };





export const GeneralErrorFallback: FC<{ eventId: string; error: unknown }> = ({
    eventId,
    error,
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <SuboptimalState
        icon={IconAlertCircle}
        title={shuziBiTranslate("lightdash:ui_something_went_wrong_1dc544d0")}
        description={
            <Stack
                gap="xs"
                p="xs"
                bg="ldGray.1"
                className={classes.errorDetails}
            >
                <Text><ShuziBiText i18nKey="lightdash:ui_you_can_contact_support_with_the_following_error_id_cc96c3ab" /></Text>
                <CodeBlock
                    code={`Error ID: ${eventId}\n${
                        error instanceof Error ? error.toString() : ''
                    }`}
                    language="javascript"
                    maw="400"
                    ta="left"
                />
            </Stack>
        }
    />
); };
