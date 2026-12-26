// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ActionIcon,
    Box,
    Button,
    Group,
    Menu,
    ScrollArea,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import { useUncontrolled } from '@mantine/hooks';
import { IconBrush, IconCheck, IconChevronDown } from '@tabler/icons-react';
import { type FC } from 'react';
import MantineIcon from '../../../components/common/MantineIcon';
import { useOrganizationDesigns } from '../hooks/useOrganizationDesigns';
import { ManageThemesMenuItem } from './ManageThemesMenuItem';
import classes from './ThemePicker.module.css';

const LIGHTDASH_DEFAULT_LABEL = 'No theme';


const COMPACT_EMPTY_LABEL = 'Apply theme';
const LIGHTDASH_DEFAULT_DESCRIPTION =
    'No shared design assets - prompt any style you want';

type Props = {



    value: string | null;
    onChange: (designUuid: string | null) => void;
    disabled?: boolean;




    lockedAfterCreation?: boolean;
    compact?: boolean;
    iconOnly?: boolean;
    opened?: boolean;
    onOpenedChange?: (opened: boolean) => void;

    fallbackLabel?: string;
    selectionHint?: string;
};

export const ThemePicker: FC<Props> = ({
    value,
    onChange,
    disabled,
    lockedAfterCreation,
    compact,
    iconOnly = false,
    opened: openedProp,
    onOpenedChange,
    fallbackLabel,
    selectionHint,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [opened, setOpened] = useUncontrolled({
        value: openedProp,
        defaultValue: false,
        onChange: onOpenedChange,
    });
    const { data: themes = [] } = useOrganizationDesigns();

    const selected = value ? themes.find((t) => t.designUuid === value) : null;
    const label = selected?.name ?? fallbackLabel ?? LIGHTDASH_DEFAULT_LABEL;
    const hasSelection = value !== null;
    const description = selected
        ? selected.description || null
        : LIGHTDASH_DEFAULT_DESCRIPTION;



    const compactLabel = hasSelection
        ? label
        : (fallbackLabel ?? COMPACT_EMPTY_LABEL);
    const button =
        compact && iconOnly ? (
            <ActionIcon
                variant="subtle"
                color="gray"
                size={32}
                radius="xl"
                className={classes.compactTrigger}
                data-selected={hasSelection}
                onClick={() => setOpened(!opened)}
                disabled={disabled || lockedAfterCreation}
                aria-label={
                    hasSelection || fallbackLabel
                        ? shuziBiTranslate("lightdash:template_0df1c96f23de", {v0: String(label)})
                        : COMPACT_EMPTY_LABEL
                }
                title={
                    hasSelection || fallbackLabel
                        ? shuziBiTranslate("lightdash:template_0df1c96f23de", {v0: String(label)})
                        : COMPACT_EMPTY_LABEL
                }
            >
                <MantineIcon icon={IconBrush} size={16} />
            </ActionIcon>
        ) : compact ? (
            <Button
                variant="subtle"
                size="xs"
                radius="xl"
                color="gray"
                h="auto"
                py={6}
                className={classes.compactTrigger}
                data-selected={hasSelection}
                onClick={() => setOpened(!opened)}
                disabled={disabled || lockedAfterCreation}
                leftSection={<MantineIcon icon={IconBrush} size={14} />}
                rightSection={<MantineIcon icon={IconChevronDown} size={12} />}
                aria-label={
                    hasSelection || fallbackLabel
                        ? shuziBiTranslate("lightdash:template_0df1c96f23de", {v0: String(label)})
                        : COMPACT_EMPTY_LABEL
                }
            >
                <Group gap={5} wrap="nowrap">
                    {hasSelection && (
                        <Text
                            span
                            size="xs"
                            fw={500}
                            lh={1.2}
                            className={classes.compactPrefix}
                        > <ShuziBiText i18nKey="lightdash:ui_theme_1deecedc" /> </Text>
                    )}
                    <Text span size="xs" fw={600} lh={1.2} lineClamp={1}>
                        {compactLabel}
                    </Text>
                </Group>
            </Button>
        ) : (
            <Button
                variant="default"
                size="xs"
                color="gray"
                miw={200}
                h="auto"
                py="xs"
                justify="space-between"
                onClick={() => setOpened(!opened)}
                disabled={disabled || lockedAfterCreation}
                rightSection={<MantineIcon icon={IconChevronDown} size={12} />}
                aria-label={shuziBiTranslate("lightdash:template_0df1c96f23de", {v0: String(label)})}
                classNames={{ label: classes.triggerWrap }}
            >
                <Stack gap={2} align="flex-start" w="100%">
                    <Text size="sm" fw={600} lh={1.2} ta="left">
                        {label}
                    </Text>
                    {description && (
                        <Text
                            size="xs"
                            c="dimmed"
                            lh={1.3}
                            lineClamp={3}
                            ta="left"
                        >
                            {description}
                        </Text>
                    )}
                </Stack>
            </Button>
        );

    const themeOption = (
        key: string,
        optionLabel: string,
        optionDescription: string | null,
        isActive: boolean,
        onSelect: () => void,
        badge?: string,
    ) => (
        <Menu.Item
            key={key}
            disabled={disabled || lockedAfterCreation}
            onClick={onSelect}
            aria-current={isActive}
            className={classes.option}
            rightSection={
                isActive ? (
                    <MantineIcon icon={IconCheck} size={14} color="indigo.6" />
                ) : null
            }
        >
            <Group gap="xs" align="center" wrap="nowrap">
                <Text size="sm" fw={500}>
                    {optionLabel}
                </Text>
                {badge && (
                    <Text size="xs" c="dimmed">
                        {badge}
                    </Text>
                )}
            </Group>
            {optionDescription && (
                <Text size="xs" c="dimmed" lineClamp={1}>
                    {optionDescription}
                </Text>
            )}
        </Menu.Item>
    );

    return (
        <Menu
            opened={opened}
            onChange={setOpened}
            onDismiss={() => setOpened(false)}
            position={compact ? 'top-start' : 'bottom-start'}
            offset={8}
            width={300}
            closeOnItemClick
        >
            <Menu.Target>
                {lockedAfterCreation ? (
                    <Tooltip
                        label={shuziBiTranslate("lightdash:ui_theme_can_t_be_changed_after_creation_04f0ae4c")}
                        position="top"
                    >


                        <Box>{button}</Box>
                    </Tooltip>
                ) : (
                    button
                )}
            </Menu.Target>
            <Menu.Dropdown className={classes.dropdown}>
                {selectionHint && <Menu.Label>{selectionHint}</Menu.Label>}
                <ScrollArea.Autosize mah={280} type="scroll">
                    {themeOption(
                        'none',
                        LIGHTDASH_DEFAULT_LABEL,
                        LIGHTDASH_DEFAULT_DESCRIPTION,
                        value === null,
                        () => onChange(null),
                    )}
                    {themes.map((theme) =>
                        themeOption(
                            theme.designUuid,
                            theme.name,
                            theme.description || null,
                            theme.designUuid === value,
                            () => onChange(theme.designUuid),
                            theme.isDefault ? shuziBiTranslate("lightdash:native_filters_summary_default") : undefined,
                        ),
                    )}
                </ScrollArea.Autosize>
                <Menu.Divider />
                <ManageThemesMenuItem />
            </Menu.Dropdown>
        </Menu>
    );
};
