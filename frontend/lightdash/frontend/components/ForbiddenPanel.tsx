// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Anchor, Box } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { type FC } from 'react';
import { Link } from 'react-router';
import { useOrganization } from '../hooks/organization/useOrganization';
import { Can } from '../providers/Ability';
import SuboptimalState from './common/SuboptimalState/SuboptimalState';

const ForbiddenPanel: FC<{ subject?: string }> = ({ subject }) => {
const shuziBiLocale = shuziBiUseLocale();

    const orgRequest = useOrganization();

    const createProjectLink = (
        <Can I="create" a={'Project'}>
            {(isAllowed) => {
                return (
                    isAllowed && (
                        <Anchor component={Link} to="/createProject"> <ShuziBiText i18nKey="lightdash:ui_or_create_a_new_project_61da3d68" /> </Anchor>
                    )
                );
            }}
        </Can>
    );

    if (orgRequest.isInitialLoading) {
        return (
            <Box mt="30vh">
                <SuboptimalState loading />
            </Box>
        );
    }

    if (orgRequest.data?.needsProject) {
        return (
            <Box mt="30vh">
                <SuboptimalState
                    title={shuziBiTranslate("lightdash:ui_your_organization_doesn_t_have_a_project_yet_91fb1eb7")}
                    description={
                        <>
                            {' '}
                            <p> <ShuziBiText i18nKey="lightdash:ui_a_project_connects_lightdash_to_your_data_ask_an_organization_admin_to_finish_setting_one_up_f3947b0b" /> </p>
                            {createProjectLink}
                        </>
                    }
                    icon={IconLock}
                />
            </Box>
        );
    }

    return (
        <Box mt="30vh">
            <SuboptimalState
                title={shuziBiTranslate("lightdash:template_e2b5fb6f3568", {v0: String((subject ? ` to this ${subject}` : ''))})}
                description={
                    <>
                        {' '}
                        <p><ShuziBiText i18nKey="lightdash:ui_please_contact_the_admin_to_request_access_fa4e5b0c" /></p>
                        {createProjectLink}
                    </>
                }
                icon={IconLock}
            />
        </Box>
    );
};

export default ForbiddenPanel;
