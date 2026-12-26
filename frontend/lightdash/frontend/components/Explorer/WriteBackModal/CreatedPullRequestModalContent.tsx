// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Anchor, Button, Stack, Text } from '@mantine/core';
import { IconGitBranch } from '@tabler/icons-react';
import MantineModal from '../../common/MantineModal';

export const CreatedPullRequestModalContent = ({
    onClose,
    data,
}: {
    onClose: () => void;
    data: { prUrl: string };
}) => {
const shuziBiLocale = shuziBiUseLocale();

    return (
        <MantineModal
            size="auto"
            opened
            onClose={onClose}
            title={shuziBiTranslate("lightdash:ui_write_back_to_project_d54fd817")}
            icon={IconGitBranch}
            actions={<Button onClick={onClose}><ShuziBiText i18nKey="lightdash:ui_close_d2c0aec0" /></Button>}
            modalRootProps={{
                onClick: (e) => e.stopPropagation(),
            }}
        >
            <Stack gap="md">
                <Text> <ShuziBiText i18nKey="lightdash:ui_your_pull_request_5d7fe0d2" />{' '}
                    <Anchor href={data.prUrl} target="_blank" fw={600}>
                        #{data.prUrl.split('/').pop()}
                    </Anchor>{' '} <ShuziBiText i18nKey="lightdash:ui_was_successfully_created_on_git_641d14b4" /> </Text>
                <Text> <ShuziBiText i18nKey="lightdash:ui_once_it_is_merged_refresh_your_project_to_see_your_updated_metrics_and_dimensions_b47d72cb" /> </Text>
            </Stack>
        </MantineModal>
    );
};
