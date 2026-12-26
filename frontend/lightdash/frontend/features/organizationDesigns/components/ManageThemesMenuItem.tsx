// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Menu, Text } from '@mantine/core';
import { IconSettings } from '@tabler/icons-react';
import { type FC } from 'react';
import { useNavigate } from 'react-router';
import MantineIcon from '../../../components/common/MantineIcon';

const MANAGE_THEMES_ROUTE = '/generalSettings/dataApps/themes';


export const ManageThemesMenuItem: FC = () => {
    const navigate = useNavigate();
    return (
        <Menu.Item
            leftSection={<MantineIcon icon={IconSettings} size={14} />}
            onClick={() => void navigate(MANAGE_THEMES_ROUTE)}
        >
            <Text size="xs"><ShuziBiText i18nKey="lightdash:ui_manage_themes_b191ad13" /></Text>
        </Menu.Item>
    );
};
