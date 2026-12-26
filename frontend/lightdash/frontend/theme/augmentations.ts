// @ts-nocheck
import type { DefaultMantineColor, MantineColorsTuple } from '@mantine/core';
import type { LD_FIELD_COLORS } from './fieldColors';

type ExtendedCustomColors =
    | 'primary'
    | 'ldGray'
    | 'ldDark'
    | 'ldBrandGray'
    | 'ldBrandViolet'
    | 'background'
    | 'foreground'
    | DefaultMantineColor;

declare module '@mantine/core' {
    export interface AccordionProps {

        transparentActiveItem?: boolean;
    }

    export interface PaperProps {
        variant?: 'dotted';
    }

    export interface LoaderProps {



        delayedMessage?: string;
    }

    export interface MantineThemeColorsOverride {
        colors: Record<ExtendedCustomColors, MantineColorsTuple>;
    }

    export interface MantineThemeOther {
        transitionTimingFunction: string;

        transitionDuration: number;
        chartFont: string;

        tableFont?: string;
        ldField: typeof LD_FIELD_COLORS;
    }
}
