// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { type Space } from '@lightdash/common';
import { Box, Stack, TextInput } from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';
import { type FC } from 'react';
import { useSpace } from '../../../hooks/useSpaces';
import InheritanceToggleCards from '../ShareSpaceModal/InheritanceToggleCards';
import { type InheritanceType } from '../ShareSpaceModal/ShareSpaceModalUtils';

type CreateSpaceModalContentProps = {
    form: UseFormReturnType<Space>;
    projectUuid: string;
    parentSpaceUuid: Space['parentSpaceUuid'];
    inheritanceValue: InheritanceType;
    onInheritanceChange: (value: InheritanceType) => void;
};

const CreateSpaceModalContent: FC<CreateSpaceModalContentProps> = ({
    form,
    projectUuid,
    parentSpaceUuid,
    inheritanceValue,
    onInheritanceChange,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const isNestedSpace = !!parentSpaceUuid;
    const { data: parentSpace } = useSpace(
        projectUuid,
        parentSpaceUuid ?? undefined,
        { enabled: isNestedSpace },
    );

    return (
        <Stack>
            <TextInput
                {...form.getInputProps('name')}
                label={shuziBiTranslate("lightdash:ui_enter_a_memorable_name_for_your_space_ed8ed646")}
                placeholder={shuziBiTranslate("lightdash:ui_eg_kpis_87416dd9")}

                data-tour-anchor="space-name"
                data-tour-input="true"
                data-tour-hint="Name your space"
                data-tour-suggest="Customer Success"
                description={
                    isNestedSpace
                        ? shuziBiTranslate("lightdash:template_a588bf37ada7", {v0: String(parentSpace?.name ?? 'the parent space')})
                        : undefined
                }
            />

            {!isNestedSpace && (
                <Box

                    data-tour-scope="create:Space"
                    data-tour-look="1"
                    data-tour-after='[data-tour-anchor="space-name"]'
                    data-tour-label="Choose who can see it"
                    data-tour-docs="explore/spaces.mdx#creating-a-space:3"
                >
                    <InheritanceToggleCards
                        value={inheritanceValue}
                        onChange={onInheritanceChange}
                    />
                </Box>
            )}
        </Stack>
    );
};

export default CreateSpaceModalContent;
