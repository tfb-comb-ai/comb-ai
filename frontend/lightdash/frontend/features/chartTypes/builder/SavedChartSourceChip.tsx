// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    Box,
    Button,
    Group,
    Loader,
    Menu,
    Text,
    UnstyledButton,
} from '@mantine/core';
import {
    IconChartBar,
    IconChevronDown,
    IconFlask,
    IconSwitchHorizontal,
    IconTable,
} from '@tabler/icons-react';
import { useState, type FC } from 'react';
import MantineIcon from '../../../components/common/MantineIcon';
import SavedChartPickerPopover from './SavedChartPickerPopover';
import { type SavedChartSourceControls } from './savedChartSource';
import classes from './SavedChartSourceChip.module.css';

type Props = {
    source: SavedChartSourceControls;
    disabled: boolean;
};






const SavedChartSourceChip: FC<Props> = ({ source, disabled }) => {
const shuziBiLocale = shuziBiUseLocale();

    const [pickerOpened, setPickerOpened] = useState(false);
    const attached = source.attached;

    if (!attached) {
        return (
            <SavedChartPickerPopover
                opened={pickerOpened}
                onOpenedChange={setPickerOpened}
                attached={null}
                onPick={source.attach}
                position="top-start"
            >
                <UnstyledButton
                    className={classes.emptyChip}
                    disabled={disabled}
                    onClick={() => setPickerOpened((opened) => !opened)}
                >
                    <MantineIcon icon={IconChartBar} size={12} />
                    <Text fz="xs" fw={500} span> <ShuziBiText i18nKey="lightdash:ui_add_saved_chart_feaf37bb" /> </Text>
                </UnstyledButton>
            </SavedChartPickerPopover>
        );
    }

    const isReady = attached.status === 'ready';

    return (
        <SavedChartPickerPopover
            opened={pickerOpened}
            onOpenedChange={setPickerOpened}
            attached={null}
            onPick={source.attach}
            position="top-start"
        >
            <Box>
                <Menu position="top-start" withinPortal>
                    <Menu.Target>
                        <UnstyledButton
                            className={classes.chip}
                            disabled={disabled}
                            aria-label={shuziBiTranslate("lightdash:template_be2ca3c307d3", {v0: String(attached.chartName)})}
                        >
                            <Group gap={4} wrap="nowrap" miw={0}>
                                {attached.status === 'running' ? (
                                    <Loader size={11} />
                                ) : (
                                    <MantineIcon
                                        icon={IconChartBar}
                                        size={12}
                                    />
                                )}
                                <Text
                                    fz="xs"
                                    fw={500}
                                    span
                                    className={classes.chipLabel}
                                >
                                    {attached.chartName}
                                </Text>
                                <MantineIcon
                                    icon={IconChevronDown}
                                    size={11}
                                    className={classes.chipChevron}
                                />
                            </Group>
                        </UnstyledButton>
                    </Menu.Target>
                    <Menu.Dropdown>
                        <Menu.Item
                            disabled={!isReady}
                            leftSection={
                                <MantineIcon icon={IconTable} size={14} />
                            }
                            onClick={source.viewRows}
                        > <ShuziBiText i18nKey="lightdash:ui_view_query_results_53366114" /> </Menu.Item>
                        <Menu.Item
                            leftSection={
                                <MantineIcon
                                    icon={IconSwitchHorizontal}
                                    size={14}
                                />
                            }
                            onClick={() => setPickerOpened(true)}
                        > <ShuziBiText i18nKey="lightdash:ui_change_saved_chart_bfee635a" /> </Menu.Item>
                        <Menu.Divider />
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconFlask} size={14} />
                            }
                            onClick={source.detach}
                        > <ShuziBiText i18nKey="lightdash:ui_use_sample_data_instead_e370b198" /> </Menu.Item>
                    </Menu.Dropdown>
                </Menu>
                {attached.status === 'error' && (
                    <Button
                        variant="subtle"
                        size="compact-xs"
                        onClick={source.retry}
                    > <ShuziBiText i18nKey="lightdash:native_filters_autocomplete_error_tryAgain" /> </Button>
                )}
            </Box>
        </SavedChartPickerPopover>
    );
};

export default SavedChartSourceChip;
