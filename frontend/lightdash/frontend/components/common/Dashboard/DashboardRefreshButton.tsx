// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { ActionIcon, Button, Menu, Text, Tooltip } from '@mantine/core';
import { useInterval } from '@mantine/hooks';
import { IconCheck, IconChevronDown, IconRefresh } from '@tabler/icons-react';
import {
    memo,
    useCallback,
    useEffect,
    useMemo,
    useState,
    type FC,
} from 'react';
import { useDashboardRefresh } from '../../../hooks/dashboard/useDashboardRefresh';
import useToaster from '../../../hooks/toaster/useToaster';
import { useStableCallback } from '../../../hooks/useStableCallback';
import useDashboardTileStatusContext from '../../../providers/Dashboard/useDashboardTileStatusContext';
import MantineIcon from '../MantineIcon';

const REFRESH_INTERVAL_OPTIONS = [
    {
        value: '5',
        get label() { return shuziBiTranslate("lightdash:ui_5m_d0ebcdac"); },
    },
    {
        value: '15',
        get label() { return shuziBiTranslate("lightdash:ui_15m_4bda89e6"); },
    },
    {
        value: '30',
        get label() { return shuziBiTranslate("lightdash:ui_30m_3529a9cd"); },
    },
    {
        value: '60',
        get label() { return shuziBiTranslate("lightdash:ui_1h_c4edfc27"); },
    },
    {
        value: '120',
        get label() { return shuziBiTranslate("lightdash:ui_2h_efc0afe4"); },
    },
];

type DashboardRefreshButtonProps = {
    onIntervalChange: (intervalMin?: number) => void;
    compact?: boolean;
    settingsOpened?: boolean;
    onSettingsClose?: () => void;
};

export const DashboardRefreshButton: FC<DashboardRefreshButtonProps> = memo(
    ({
        onIntervalChange,
        compact = false,
        settingsOpened = false,
        onSettingsClose,
    }) => {
const shuziBiLocale = shuziBiUseLocale();

        const { showToastSuccess } = useToaster();
        const [isOpen, setIsOpen] = useState(false);
        const [lastRefreshTime, setLastRefreshTime] = useState<Date | null>(
            null,
        );
        const [refreshInterval, setRefreshInterval] = useState<
            undefined | number
        >();
        const hasInterval = useMemo(
            () => Boolean(refreshInterval),
            [refreshInterval, shuziBiLocale],
        );

        const {
            isFetching,
            invalidateDashboardRelatedQueries,
            invalidateDashboardResultsQueries,
            removeDashboardResultsQueries,
        } = useDashboardRefresh();

        const clearCacheAndFetch = useDashboardTileStatusContext(
            (c) => c.clearCacheAndFetch,
        );

        const setIsAutoRefresh = useDashboardTileStatusContext(
            (c) => c.setIsAutoRefresh,
        );
        const isOneAtLeastFetching = isFetching > 0;

        const invalidateAndSetRefreshTime = useCallback(async () => {




            removeDashboardResultsQueries();
            clearCacheAndFetch();
            await invalidateDashboardRelatedQueries();
            await invalidateDashboardResultsQueries();

            setLastRefreshTime(new Date());
        }, [
            removeDashboardResultsQueries,
            clearCacheAndFetch,
            invalidateDashboardRelatedQueries,
            invalidateDashboardResultsQueries,
        , shuziBiLocale]);



        const tick = useStableCallback(() => {
            void invalidateAndSetRefreshTime();
        });
        const autoRefresh = useInterval(tick, (refreshInterval ?? 0) * 60_000);

        useEffect(() => {
            if (refreshInterval === undefined) return;
            autoRefresh.start();
            return autoRefresh.stop;

            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [refreshInterval]);

        useEffect(() => {
            return () => {
                if (!hasInterval) return;
                onIntervalChange(undefined);
            };
        }, [hasInterval, onIntervalChange]);

        return (
            <ActionIcon.Group>
                {!compact && refreshInterval !== undefined ? (
                    <ActionIcon.GroupSection
                        variant="default"
                        size="md"
                        radius="md"
                    >
                        <Text span size="xs" c="foreground"> <ShuziBiText i18nKey="lightdash:ui_every_62a90443" />{' '}
                            {
                                REFRESH_INTERVAL_OPTIONS.find(
                                    ({ value }) => refreshInterval === +value,
                                )?.label
                            }
                        </Text>
                    </ActionIcon.GroupSection>
                ) : null}
                {!compact && (
                    <Tooltip
                        position="bottom"
                        disabled={isOpen}
                        label={shuziBiTranslate("lightdash:template_d9ab89e1184e", {v0: String((lastRefreshTime ? lastRefreshTime.toLocaleTimeString() : shuziBiTranslate("lightdash:ui_never_dbe48d14")))})}
                    >
                        <ActionIcon
                            aria-label={shuziBiTranslate("lightdash:ui_refresh_dashboard_20c68e29")}
                            size="md"
                            variant="default"
                            loading={isOneAtLeastFetching}
                            onClick={() => invalidateAndSetRefreshTime()}
                        >
                            <MantineIcon icon={IconRefresh} />
                        </ActionIcon>
                    </Tooltip>
                )}
                <Menu
                    withArrow
                    closeOnItemClick
                    closeOnClickOutside
                    opened={compact ? settingsOpened : isOpen}
                    onClose={compact ? onSettingsClose : () => setIsOpen(false)}
                >
                    <Menu.Target>
                        {compact ? (
                            <Button
                                variant="subtle"
                                aria-label={shuziBiTranslate("lightdash:ui_refresh_dashboard_20c68e29")}
                                loading={isOneAtLeastFetching}
                                onClick={() =>
                                    void invalidateAndSetRefreshTime()
                                }
                                leftSection={<MantineIcon icon={IconRefresh} />}
                            > <ShuziBiText i18nKey="lightdash:ui_refresh_af3c9967" /> </Button>
                        ) : (
                            <ActionIcon
                                aria-label={shuziBiTranslate("lightdash:ui_auto_refresh_options_df76c283")}
                                size="md"
                                variant="default"
                                disabled={isOneAtLeastFetching}
                                onClick={() => setIsOpen((prev) => !prev)}
                            >
                                <MantineIcon icon={IconChevronDown} />
                            </ActionIcon>
                        )}
                    </Menu.Target>
                    <Menu.Dropdown>
                        <Menu.Label><ShuziBiText i18nKey="lightdash:ui_auto_refresh_while_viewing_0987540f" /></Menu.Label>
                        <Menu.Item
                            fz="xs"
                            onClick={() => {


                                autoRefresh.stop();
                                setRefreshInterval(undefined);
                                setIsAutoRefresh(false);
                            }}
                            disabled={refreshInterval === undefined}
                            rightSection={
                                refreshInterval === undefined ? (
                                    <MantineIcon icon={IconCheck} size="sm" />
                                ) : null
                            }
                        > <ShuziBiText i18nKey="lightdash:ui_off_13f11ba3" /> </Menu.Item>
                        {REFRESH_INTERVAL_OPTIONS.map(({ value, label }) => (
                            <Menu.Item
                                fz="xs"
                                key={value}
                                onClick={() => {
                                    const valNum = +value;
                                    setRefreshInterval(valNum);
                                    onIntervalChange(valNum);
                                    setIsAutoRefresh(true);
                                    showToastSuccess({
                                        title: shuziBiTranslate("lightdash:template_5499cab0ba78", {v0: String(REFRESH_INTERVAL_OPTIONS.find(
                                                (option) =>
                                                    value === option.value,
                                            )?.label)}),
                                    });
                                }}
                                disabled={refreshInterval === +value}
                                rightSection={
                                    refreshInterval === +value ? (
                                        <MantineIcon
                                            icon={IconCheck}
                                            size="sm"
                                        />
                                    ) : null
                                }
                            >
                                {label}
                            </Menu.Item>
                        ))}
                    </Menu.Dropdown>
                </Menu>
            </ActionIcon.Group>
        );
    },
);
