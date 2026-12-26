// @ts-nocheck
import {
    MantineProvider as MantineProviderBase,
    mergeThemeOverrides,
    type MantineColorSchemeManager,
    type MantineThemeOverride,
} from '@mantine/core';
import { useContext, useMemo, type FC } from 'react';
import { getMantineThemeOverride, type ColorScheme } from '../theme';
import { cssVariablesResolver } from '../theme/cssVariablesResolver';
import CodeHighlightProvider from './CodeHighlightProvider';
import { ColorSchemeContext } from './ColorSchemeContext';

type Props = {
    themeOverride?: MantineThemeOverride;
    forceColorScheme?: 'light' | 'dark';
    notificationsLimit?: number;
    cssVariablesSelector?: string;
    getRootElement?: () => HTMLElement | undefined;
    env?: 'default' | 'test';



    withCssVariables?: boolean;


    withGlobalClasses?: boolean;
};





const createFixedColorSchemeManager = (
    colorScheme: ColorScheme,
): MantineColorSchemeManager => ({
    get: () => colorScheme,
    set: () => {},
    subscribe: () => {},
    unsubscribe: () => {},
    clear: () => {},
});

const MantineBaseProvider: FC<React.PropsWithChildren<Props>> = ({
    children,
    themeOverride,
    forceColorScheme,
    cssVariablesSelector,
    getRootElement,
    env,
    withCssVariables = true,
    withGlobalClasses = true,
}) => {


    const appColorScheme = useContext(ColorSchemeContext)?.colorScheme;
    const resolvedColorScheme = forceColorScheme || appColorScheme || 'light';
    const colorSchemeManager = useMemo(
        () => createFixedColorSchemeManager(resolvedColorScheme),
        [resolvedColorScheme],
    );
    const baseTheme = useMemo(
        () => getMantineThemeOverride(resolvedColorScheme),
        [resolvedColorScheme],
    );


    const mergedTheme = useMemo(
        () =>
            themeOverride
                ? mergeThemeOverrides(baseTheme, themeOverride)
                : baseTheme,
        [baseTheme, themeOverride],
    );

    return (
        <MantineProviderBase
            theme={mergedTheme}
            forceColorScheme={resolvedColorScheme}
            defaultColorScheme={resolvedColorScheme}
            colorSchemeManager={colorSchemeManager}
            cssVariablesResolver={cssVariablesResolver}
            cssVariablesSelector={cssVariablesSelector}
            getRootElement={getRootElement}
            env={env}
            withCssVariables={withCssVariables}
            withGlobalClasses={withGlobalClasses}
        >
            <CodeHighlightProvider>{children}</CodeHighlightProvider>
        </MantineProviderBase>
    );
};

export default MantineBaseProvider;
