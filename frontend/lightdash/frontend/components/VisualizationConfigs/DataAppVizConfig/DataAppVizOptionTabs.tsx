// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    type DataAppVizConfigOption,
    type DataAppVizOptionValue,
    type DataAppVizOptionValues,
    type DataAppVizPaletteDeclaration,
} from '@lightdash/common';
import { Stack, Tabs } from '@mantine/core';
import { useMemo, type FC, type ReactNode } from 'react';
import OverflowTabsList from '../../common/OverflowTabsList/OverflowTabsList';
import { Config } from '../common/Config';
import DataAppVizOptionControl from './DataAppVizOptionControl';
import { groupDataAppVizOptions } from './dataAppVizOptionGroups';

type Props = {

    generalContent: ReactNode;
    configOptions: DataAppVizConfigOption[];

    values: DataAppVizOptionValues;
    onChange: (name: string, value: DataAppVizOptionValue) => void;

    colorPalette: DataAppVizPaletteDeclaration | null;

    resolvedColorPalette: string[];





    paletteControl: ReactNode;
};









const DataAppVizOptionTabs: FC<Props> = ({
    generalContent,
    configOptions,
    values,
    onChange,
    colorPalette,
    resolvedColorPalette,
    paletteControl,
}) => {
    const optionGroups = useMemo(
        () => groupDataAppVizOptions(configOptions, colorPalette),
        [configOptions, colorPalette],
    );

    if (optionGroups.length === 0) return <>{generalContent}</>;

    return (
        <Tabs defaultValue="general" keepMounted={false}>
            <OverflowTabsList mb="sm">
                <Tabs.Tab px="sm" value="general"> <ShuziBiText i18nKey="lightdash:ui_general_01940fd6" /> </Tabs.Tab>
                {optionGroups.map((group) => (
                    <Tabs.Tab key={group.id} px="sm" value={group.id}>
                        {group.label}
                    </Tabs.Tab>
                ))}
            </OverflowTabsList>

            <Tabs.Panel value="general">{generalContent}</Tabs.Panel>

            {optionGroups.map((group) => (
                <Tabs.Panel key={group.id} value={group.id}>
                    <Stack>
                        {group.options.map((option) => (
                            <Config key={option.name}>
                                <Config.Section>
                                    <DataAppVizOptionControl
                                        option={option}
                                        value={values[option.name]}
                                        colorPalette={resolvedColorPalette}
                                        onChange={(value) =>
                                            onChange(option.name, value)
                                        }
                                    />
                                </Config.Section>
                            </Config>
                        ))}
                        {group.hasPalette && paletteControl}
                    </Stack>
                </Tabs.Panel>
            ))}
        </Tabs>
    );
};

export default DataAppVizOptionTabs;
