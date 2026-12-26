// @ts-nocheck
import { useComputedColorScheme } from '@mantine/core';


export const useEditorTheme = () => {
    const isDark = useComputedColorScheme('light') === 'dark';
    return {
        monaco: isDark ? 'lightdash-dark' : 'lightdash-light',
        ace: isDark ? 'tomorrow_night' : 'github',
    } as const;
};
