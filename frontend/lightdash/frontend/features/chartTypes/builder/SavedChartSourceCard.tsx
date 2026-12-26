// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    assertUnreachable,
    getItemLabelWithoutTableName,
    MAX_APP_VIZ_BUILD_SAMPLE_ROWS,
} from '@lightdash/common';
import {
    Anchor,
    Box,
    Button,
    CloseButton,
    Group,
    Loader,
    Paper,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import {
    IconChartBar,
    IconRefresh,
    IconSearch,
    IconSwitchHorizontal,
    IconTable,
} from '@tabler/icons-react';
import { useState, type FC } from 'react';
import FieldIcon from '../../../components/common/Filters/FieldIcon';
import MantineIcon from '../../../components/common/MantineIcon';
import SavedChartPickerPopover from './SavedChartPickerPopover';
import {
    type AttachedSavedChart,
    type SavedChartSourceControls,
} from './savedChartSource';
import classes from './SavedChartSourceCard.module.css';

type Props = { source: SavedChartSourceControls };

const rowsLabel = (rowCount: number): string =>
    `${rowCount} ${rowCount === 1 ? 'row' : 'rows'}`;



const MetaLine: FC<{ attached: AttachedSavedChart }> = ({ attached }) => {
    const space = attached.spaceName ?? 'Saved charts';
    switch (attached.status) {
        case 'running':
            return (
                <Group gap={6} wrap="nowrap" flex="0 0 auto">
                    <Loader size={12} />
                    <Text fz="xs" c="dimmed" truncate> <ShuziBiText i18nKey="lightdash:ui_saved_chart_3fe384df" /> {space} <ShuziBiText i18nKey="lightdash:ui_running_query_0e9d7f4c" /> </Text>
                </Group>
            );
        case 'error':
            return (
                <Text fz="xs" c="red" truncate flex="0 0 auto"> <ShuziBiText i18nKey="lightdash:ui_saved_chart_3fe384df" /> {space} <ShuziBiText i18nKey="lightdash:ui_query_failed_8fd5d56d" /> </Text>
            );
        case 'ready':
            return (
                <Text fz="xs" c="dimmed" truncate flex="0 0 auto"> <ShuziBiText i18nKey="lightdash:ui_saved_chart_3fe384df" /> {space} · {rowsLabel(attached.rowCount ?? 0)}
                </Text>
            );
        default:
            return assertUnreachable(
                attached.status,
                'Unknown saved chart source status',
            );
    }
};





const SavedChartSourceCard: FC<Props> = ({ source }) => {
const shuziBiLocale = shuziBiUseLocale();

    const [pickerOpened, setPickerOpened] = useState(false);
    const attached = source.attached;

    if (!attached) {
        return (
            <Paper className={classes.emptyCard} variant="dotted">
                <Group gap="sm" wrap="nowrap">
                    <Box className={classes.iconTile}>
                        <MantineIcon icon={IconChartBar} size={18} />
                    </Box>
                    <Stack gap={2} flex={1} miw={0}>
                        <Text fz="sm" fw={500} c="ldGray.8"> <ShuziBiText i18nKey="lightdash:ui_use_a_saved_chart_ef07420b" /> </Text>
                        <Text fz="xs" c="dimmed" lh={1.5}> <ShuziBiText i18nKey="lightdash:ui_preview_and_build_against_real_fields_instead_of_sample_data_you_can_switch_back_any_time_4dddd23a" /> </Text>
                    </Stack>
                    <SavedChartPickerPopover
                        opened={pickerOpened}
                        onOpenedChange={setPickerOpened}
                        attached={null}
                        onPick={source.attach}
                    >
                        <Button
                            variant="default"
                            size="xs"
                            leftSection={
                                <MantineIcon icon={IconSearch} size={14} />
                            }
                            onClick={() => setPickerOpened((opened) => !opened)}
                        > <ShuziBiText i18nKey="lightdash:ui_choose_saved_chart_876dcdfc" /> </Button>
                    </SavedChartPickerPopover>
                </Group>
            </Paper>
        );
    }

    return (
        <Stack gap={6} className={classes.attachedWrapper}>
            <Group className={classes.attachedCard} gap="sm" wrap="nowrap">
                <Box className={classes.iconTileAccent}>
                    <MantineIcon icon={IconChartBar} size={18} />
                </Box>
                <Stack gap={6} flex={1} miw={0}>
                    <Group gap="xs" align="baseline" wrap="nowrap">
                        <Text fz="sm" fw={500} truncate>
                            {attached.chartName}
                        </Text>
                        <MetaLine attached={attached} />
                    </Group>
                    {attached.status === 'error' && (
                        <Text fz="xs" c="red" lh={1.4}>
                            {attached.message ?? 'Couldn’t run this chart.'}
                        </Text>
                    )}
                    {attached.columns.length > 0 && (
                        <Group gap={6}>
                            {attached.columns.map((item, index) => (
                                <Group

                                    key={`${getItemLabelWithoutTableName(item)}-${index}`}
                                    className={classes.fieldBadge}
                                    gap={4}
                                    wrap="nowrap"
                                >
                                    <FieldIcon item={item} size={12} />
                                    <Text fz="xs" fw={500}>
                                        {getItemLabelWithoutTableName(item)}
                                    </Text>
                                </Group>
                            ))}
                        </Group>
                    )}
                </Stack>
                <Group gap={6} wrap="nowrap">
                    {attached.status === 'error' && (
                        <Button
                            variant="default"
                            size="xs"
                            leftSection={
                                <MantineIcon icon={IconRefresh} size={14} />
                            }
                            onClick={source.retry}
                        > <ShuziBiText i18nKey="lightdash:native_filters_autocomplete_error_tryAgain" /> </Button>
                    )}
                    {attached.status === 'ready' && (
                        <Button
                            variant="default"
                            size="xs"
                            leftSection={
                                <MantineIcon icon={IconTable} size={14} />
                            }
                            onClick={source.viewRows}
                        > <ShuziBiText i18nKey="lightdash:ui_view_query_results_53366114" /> </Button>
                    )}
                    <SavedChartPickerPopover
                        opened={pickerOpened}
                        onOpenedChange={setPickerOpened}
                        attached={null}
                        onPick={source.attach}
                    >
                        <Button
                            variant="default"
                            size="xs"
                            leftSection={
                                <MantineIcon
                                    icon={IconSwitchHorizontal}
                                    size={14}
                                />
                            }
                            onClick={() => setPickerOpened((opened) => !opened)}
                        > <ShuziBiText i18nKey="lightdash:native_filters_required_change" /> </Button>
                    </SavedChartPickerPopover>
                    <Tooltip label={shuziBiTranslate("lightdash:ui_use_sample_data_instead_e370b198")}>
                        <CloseButton
                            aria-label={shuziBiTranslate("lightdash:ui_use_sample_data_instead_e370b198")}
                            onClick={source.detach}
                        />
                    </Tooltip>
                </Group>
            </Group>
            <Text fz="xs" c="dimmed" ta="center">
                {source.includeRows ? (
                    `Sample data included · sends up to ${MAX_APP_VIZ_BUILD_SAMPLE_ROWS} rows with your prompt.`
                ) : (
                    <> <ShuziBiText i18nKey="lightdash:ui_rows_aren_t_sent_with_your_prompt_62c284f9" />{' '}
                        <Anchor
                            component="button"
                            type="button"
                            fz="xs"
                            onClick={() => source.setIncludeRows(true)}
                        > <ShuziBiText i18nKey="lightdash:ui_include_sample_data_a33ef1fa" /> </Anchor>{' '} <ShuziBiText i18nKey="lightdash:ui_to_send_up_to_ebc340ff" /> {MAX_APP_VIZ_BUILD_SAMPLE_ROWS}.
                    </>
                )}
            </Text>
        </Stack>
    );
};

export default SavedChartSourceCard;
