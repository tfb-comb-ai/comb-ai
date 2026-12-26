// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { Box, Button, Stack, TextInput } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import { useEffect, type FC } from 'react';
import MantineIcon from '../MantineIcon';
import InheritanceToggleCards from '../ShareSpaceModal/InheritanceToggleCards';
import { InheritanceType } from '../ShareSpaceModal/ShareSpaceModalUtils';

type SpaceCreationFormProps = {
    spaceName: string;
    onSpaceNameChange: (name: string) => void;
    onCancel: () => void;
    isLoading?: boolean;
    parentSpaceName?: string;
    inheritanceValue?: InheritanceType;
    onInheritanceChange?: (value: InheritanceType) => void;
};

const SpaceCreationForm: FC<SpaceCreationFormProps> = ({
    spaceName,
    onSpaceNameChange,
    onCancel,
    isLoading,
    parentSpaceName,
    inheritanceValue = InheritanceType.OWN_ONLY,
    onInheritanceChange = () => {},
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const isNestedSpace = !!parentSpaceName;

    useEffect(() => {
        onInheritanceChange(
            isNestedSpace ? InheritanceType.INHERIT : InheritanceType.OWN_ONLY,
        );
    }, [isNestedSpace, onInheritanceChange]);

    return (
        <Stack gap="xs">
            <Box>
                <Button
                    variant="subtle"
                    leftSection={<MantineIcon icon={IconArrowLeft} />}
                    onClick={onCancel}
                    disabled={isLoading}
                    size="xs"
                > <ShuziBiText i18nKey="lightdash:ui_back_to_space_selection_6b0831f4" /> </Button>
            </Box>

            <TextInput
                label={shuziBiTranslate("lightdash:ui_name_fe11d138")}
                placeholder={shuziBiTranslate("lightdash:ui_space_name_018a7042")}
                required
                disabled={isLoading}
                value={spaceName}
                onChange={(e) => onSpaceNameChange(e.target.value)}
                description={
                    isNestedSpace
                        ? shuziBiTranslate("lightdash:template_ea6f6c41b93c", {v0: String(parentSpaceName)})
                        : undefined
                }
            />

            {!isNestedSpace && (
                <InheritanceToggleCards
                    value={inheritanceValue}
                    onChange={onInheritanceChange}
                    disabled={isLoading}
                />
            )}
        </Stack>
    );
};

export default SpaceCreationForm;
