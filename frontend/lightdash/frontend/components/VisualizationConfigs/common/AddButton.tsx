// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Button, type ButtonProps } from '@mantine/core';
import { forwardRef, type ButtonHTMLAttributes } from 'react';

type Props = ButtonProps & ButtonHTMLAttributes<HTMLButtonElement>;

export const AddButton = forwardRef<HTMLButtonElement, Props>((props, ref) => (
    <Button
        ref={ref}
        size="compact-sm"
        variant="subtle"
        leftSection="+"
        {...props}
    > <ShuziBiText i18nKey="lightdash:ui_add_c5573507" /> </Button>
));

AddButton.displayName = 'AddButton';
