// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DateGranularity,
    getControlActiveGranularity,
    isStandardDateGranularity,
    pruneDateZoomConfig,
    type DateZoomConfig,
    type DateZoomControl,
} from '@lightdash/common';
import {
    Box,
    Button,
    Divider,
    Group,
    Menu,
    Popover,
    Tooltip,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
    IconChevronDown,
    IconEye,
    IconEyeOff,
    IconSettings,
    IconTrash,
} from '@tabler/icons-react';
import { useMemo, useState, type FC } from 'react';
import { v4 as uuid4 } from 'uuid';
import MantineIcon from '../../../components/common/MantineIcon';
import { useUiStrings } from '../../../ee/providers/Embed/useUiStrings';
import useDashboardContext from '../../../providers/Dashboard/useDashboardContext';
import useDashboardTileStatusContext from '../../../providers/Dashboard/useDashboardTileStatusContext';
import { getGranularityLabel } from '../utils';
import styles from './DateZoom.module.css';
import { DateZoomControlConfig } from './DateZoomControlConfig';

type Props = {
    isEditMode: boolean;
};

export const DateZoomControlPills: FC<Props> = ({ isEditMode }) => {
const shuziBiLocale = shuziBiUseLocale();

    const getUiString = useUiStrings();
    const dateZoomConfig = useDashboardContext((c) => c.dateZoomConfig);
    const setDateZoomConfig = useDashboardContext((c) => c.setDateZoomConfig);
    const controlGranularities = useDashboardContext(
        (c) => c.controlGranularities,
    );
    const setControlGranularity = useDashboardContext(
        (c) => c.setControlGranularity,
    );
    const availableCustomGranularities = useDashboardTileStatusContext(
        (c) => c.availableCustomGranularities,
    );
    const dateZoomGranularities = useDashboardContext(
        (c) => c.dateZoomGranularities,
    );
    const defaultDateZoomGranularity = useDashboardContext(
        (c) => c.defaultDateZoomGranularity,
    );



    const standardGranularities = useMemo(
        () => dateZoomGranularities.filter(isStandardDateGranularity),
        [dateZoomGranularities],
    );
    const customGranularities = useMemo(
        () =>
            dateZoomGranularities
                .filter((g) => !isStandardDateGranularity(g))
                .sort((a, b) =>
                    getGranularityLabel(
                        a,
                        availableCustomGranularities,
                        getUiString,
                    ).localeCompare(
                        getGranularityLabel(
                            b,
                            availableCustomGranularities,
                            getUiString,
                        ),
                    ),
                ),
        [dateZoomGranularities, availableCustomGranularities, getUiString],
    );

    const [editingControl, setEditingControl] = useState<DateZoomControl>();


    const [isSubPopoverOpen, { open: openSubPopover, close: closeSubPopover }] =
        useDisclosure();



    const isAddingNew =
        !!editingControl &&
        !dateZoomConfig.controls.some((c) => c.uuid === editingControl.uuid);

    const handleSave = (nextConfig: DateZoomConfig) => {
        setDateZoomConfig(nextConfig);
        setEditingControl(undefined);
    };

    const handleDelete = (controlUuid: string) => {
        setDateZoomConfig(
            pruneDateZoomConfig({
                ...dateZoomConfig,
                controls: dateZoomConfig.controls.filter(
                    (c) => c.uuid !== controlUuid,
                ),
            }),
        );
        setEditingControl(undefined);
    };

    const handleToggleHidden = (control: DateZoomControl) => {
        setDateZoomConfig({
            ...dateZoomConfig,
            controls: dateZoomConfig.controls.map((c) =>
                c.uuid === control.uuid ? { ...c, hidden: !c.hidden } : c,
            ),
        });
    };

    const visibleControls = dateZoomConfig.controls.filter(
        (control) => isEditMode || !control.hidden,
    );




    const closeConfig = () => setEditingControl(undefined);
    const popoverProps = {
        position: 'bottom-end',
        withArrow: true,
        withinPortal: true,
        trapFocus: true,
        shadow: 'md',
        offset: 1,
        arrowOffset: 14,
        closeOnEscape: !isSubPopoverOpen,
        closeOnClickOutside: !isSubPopoverOpen,
        onClose: closeConfig,


        onDismiss: !isSubPopoverOpen ? closeConfig : undefined,
    } as const;

    return (
        <Group gap="xs" wrap="nowrap">
            {visibleControls.map((control) => {
                const activeGranularity = getControlActiveGranularity(
                    control,
                    controlGranularities,
                );
                const isEditing = editingControl?.uuid === control.uuid;
                return (
                    <Group key={control.uuid} gap={0} wrap="nowrap">
                        <Popover opened={isEditing} {...popoverProps}>
                            <Popover.Target>
                                <Box>
                                    <Menu
                                        withArrow
                                        position="bottom-end"
                                        offset={1}
                                        arrowOffset={14}
                                        closeOnItemClick
                                        disabled={isEditing}
                                    >
                                        <Menu.Target>
                                            <Button
                                                size="xs"
                                                variant="default"
                                                classNames={{
                                                    root: isEditMode
                                                        ? styles.segmentStart
                                                        : styles.pill,
                                                }}
                                                rightSection={
                                                    <MantineIcon
                                                        icon={IconChevronDown}
                                                    />
                                                }
                                            >
                                                {control.name} ·{' '}
                                                {getGranularityLabel(
                                                    activeGranularity,
                                                    availableCustomGranularities,
                                                    getUiString,
                                                )}
                                            </Button>
                                        </Menu.Target>
                                        <Menu.Dropdown>
                                            <Menu.Label><ShuziBiText i18nKey="lightdash:ui_granularity_69bf4cc9" /></Menu.Label>
                                            {standardGranularities.map(
                                                (granularity) => (
                                                    <Menu.Item
                                                        key={granularity}
                                                        fz="xs"
                                                        disabled={
                                                            activeGranularity ===
                                                            granularity
                                                        }
                                                        onClick={() =>
                                                            setControlGranularity(
                                                                control.uuid,
                                                                granularity,
                                                            )
                                                        }
                                                    >
                                                        {getGranularityLabel(
                                                            granularity,
                                                            availableCustomGranularities,
                                                            getUiString,
                                                        )}
                                                    </Menu.Item>
                                                ),
                                            )}
                                            {customGranularities.length > 0 && (
                                                <>
                                                    <Menu.Divider />
                                                    <Menu.Label> <ShuziBiText i18nKey="lightdash:ui_custom_f22813ad" /> </Menu.Label>
                                                    {customGranularities.map(
                                                        (granularity) => (
                                                            <Menu.Item
                                                                key={
                                                                    granularity
                                                                }
                                                                fz="xs"
                                                                disabled={
                                                                    activeGranularity ===
                                                                    granularity
                                                                }
                                                                onClick={() =>
                                                                    setControlGranularity(
                                                                        control.uuid,
                                                                        granularity,
                                                                    )
                                                                }
                                                            >
                                                                {getGranularityLabel(
                                                                    granularity,
                                                                    availableCustomGranularities,
                                                                    getUiString,
                                                                )}
                                                            </Menu.Item>
                                                        ),
                                                    )}
                                                </>
                                            )}
                                            <Menu.Divider />
                                            <Menu.Item
                                                fz="xs"
                                                onClick={() =>
                                                    setControlGranularity(
                                                        control.uuid,
                                                        undefined,
                                                    )
                                                }
                                            > <ShuziBiText i18nKey="lightdash:ui_reset_to_default_0dc541d5" /> </Menu.Item>
                                            {isEditMode && (
                                                <>
                                                    <Menu.Item
                                                        fz="xs"
                                                        leftSection={
                                                            <MantineIcon
                                                                icon={
                                                                    IconSettings
                                                                }
                                                            />
                                                        }
                                                        onClick={() =>
                                                            setEditingControl(
                                                                control,
                                                            )
                                                        }
                                                    > <ShuziBiText i18nKey="lightdash:ui_configure_4dc1bc1a" /> </Menu.Item>
                                                    <Menu.Item
                                                        fz="xs"
                                                        color="red"
                                                        leftSection={
                                                            <MantineIcon
                                                                icon={IconTrash}
                                                            />
                                                        }
                                                        onClick={() =>
                                                            handleDelete(
                                                                control.uuid,
                                                            )
                                                        }
                                                    > <ShuziBiText i18nKey="lightdash:ui_remove_6f2c1806" /> </Menu.Item>
                                                </>
                                            )}
                                        </Menu.Dropdown>
                                    </Menu>
                                </Box>
                            </Popover.Target>
                            <Popover.Dropdown>
                                {isEditing && editingControl && (
                                    <DateZoomControlConfig
                                        control={editingControl}
                                        config={dateZoomConfig}
                                        onSave={handleSave}
                                        popoverProps={{
                                            onDropdownOpen: openSubPopover,
                                            onDropdownClose: closeSubPopover,
                                        }}
                                    />
                                )}
                            </Popover.Dropdown>
                        </Popover>

                        {isEditMode && (
                            <>
                                <Divider orientation="vertical" />

                                <Tooltip
                                    label={
                                        control.hidden
                                            ? 'Hidden from viewers. Click to show.'
                                            : 'Visible to viewers. Click to hide.'
                                    }
                                >
                                    <Button
                                        aria-label={shuziBiTranslate("lightdash:ui_toggle_zoom_control_visibility_for_viewers_534f29ca")}
                                        size="xs"
                                        variant="default"
                                        color="ldGray"
                                        onClick={() =>
                                            handleToggleHidden(control)
                                        }
                                        classNames={{
                                            root: styles.segmentEnd,
                                        }}
                                    >
                                        <MantineIcon
                                            icon={
                                                control.hidden
                                                    ? IconEyeOff
                                                    : IconEye
                                            }
                                        />
                                    </Button>
                                </Tooltip>
                            </>
                        )}
                    </Group>
                );
            })}

            {isEditMode && (
                <Popover opened={isAddingNew} {...popoverProps}>
                    <Popover.Target>
                        <Button
                            size="xs"
                            variant="default"
                            classNames={{ root: styles.addControl }}
                            onClick={() =>
                                setEditingControl({
                                    uuid: uuid4(),
                                    name: 'Date zoom',
                                    granularity:
                                        defaultDateZoomGranularity ??
                                        dateZoomGranularities[0] ??
                                        DateGranularity.MONTH,
                                })
                            }
                        > <ShuziBiText i18nKey="lightdash:ui_add_date_zoom_e1152c81" /> </Button>
                    </Popover.Target>
                    <Popover.Dropdown>
                        {isAddingNew && editingControl && (
                            <DateZoomControlConfig
                                key={editingControl.uuid}
                                control={editingControl}
                                config={dateZoomConfig}
                                onSave={handleSave}
                                popoverProps={{
                                    onDropdownOpen: openSubPopover,
                                    onDropdownClose: closeSubPopover,
                                }}
                            />
                        )}
                    </Popover.Dropdown>
                </Popover>
            )}
        </Group>
    );
};
