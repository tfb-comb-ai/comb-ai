// @ts-nocheck
import { createContext, useContext } from 'react';
import { type ColorScheme } from '../theme';

type ColorSchemeContextValue = {
    colorScheme: ColorScheme;
    toggleColorScheme: () => void;
};

export const ColorSchemeContext = createContext<ColorSchemeContextValue | null>(
    null,
);




export const useAppColorScheme = (): ColorSchemeContextValue => {
    const context = useContext(ColorSchemeContext);
    if (!context) {
        throw new Error(
            'useAppColorScheme must be used within MantineProvider',
        );
    }
    return context;
};
