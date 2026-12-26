// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    DashboardTileTypes,
    isDashboardChartTileType,
    LOADING_CHART_OVERLAY_CLASS,
    type Dashboard,
} from '@lightdash/common';
import {
    ActionIcon,
    Box,
    Card,
    Flex,
    Group,
    Menu,
    Paper,
    rem,
    Text,
    Tooltip,
} from '@mantine/core';
import {
    useDebouncedValue,
    useHover,
    useMediaQuery,
    useToggle,
} from '@mantine/hooks';
import {
    IconArrowAutofitContent,
    IconCircleCheckFilled,
    IconDots,
    IconEdit,
    IconExternalLink,
    IconGripVertical,
    IconLink,
    IconTrash,
    IconDotsVertical,
} from '@tabler/icons-react';
import { clsx } from 'clsx';
import { useState } from 'react';
import { headerFontSize, readTitleStyle, resolveTitle, storedTitleStyle, titleStyleCss } from '@/lightdash/adapter/tile-title'; // SHUZI-PATCH
import { useUiStrings } from '../../../ee/providers/Embed/useUiStrings';
import { useCopyTileLink } from '../../../hooks/dashboard/useTileLink';
import { useDelayedHover } from '../../../hooks/useDelayedHover';
import { FloatingActionsPill } from '../../common/FloatingActionsPill';
import MantineIcon from '../../common/MantineIcon';
import DeleteChartTileThatBelongsToDashboardModal from '../../common/modal/DeleteChartTileThatBelongsToDashboardModal';
import ChartUpdateModal from '../TileForms/ChartUpdateModal';
import MoveTileToTabModal from '../TileForms/MoveTileToTabModal';
import TileUpdateModal from '../TileForms/TileUpdateModal';
import LoadingSkeletonOverlay from './LoadingSkeletonOverlay';
import styles from './TileBase.module.css';
import { type TileBaseProps } from './types';

const TileBase = <T extends Dashboard['tiles'][number]>({
    isEditMode,
    title,
    titleLeftIcon,
    verification = null,
    chartName,
    description = null,
    tile,
    isLoading = false,
    hasError = false,
    chartKind,
    extraMenuItems = null,
    mobileMenuItems,
    onDelete,
    onEdit,
    children,
    extraHeaderElement,
    visibleHeaderElement,
    hasNonMenuHeaderContent = false,
    titleHref,
    minimal = false,
    tabs,
    lockHeaderVisibility = false,
    transparent = false,
    fullWidth = false,
}: TileBaseProps<T>) => {
const shuziBiLocale = shuziBiUseLocale();

const getUiString = useUiStrings();
    const [isEditingTileContent, setIsEditingTileContent] = useState(false);
    const [isMovingTabs, setIsMovingTabs] = useState(false);

    const [
        isDeletingChartThatBelongsToDashboard,
        setIsDeletingChartThatBelongsToDashboard,
    ] = useState(false);
    const { hovered: rawContainerHovered, ref: containerRef } = useHover();

    const [debouncedContainerHovered] = useDebouncedValue(
        rawContainerHovered,
        200,
    );
    const containerHovered = rawContainerHovered || debouncedContainerHovered;

    const { isHovered: chartHovered, ...chartHoveredProps } = useDelayedHover({
        delay: 500,
    });
    const [titleHovered, setTitleHovered] = useState(false);
    const [isMenuOpen, toggleMenu] = useToggle([false, true]);
    const isPhoneLayout = useMediaQuery('(width < 32em)', undefined, {
        getInitialValueInEffect: false,
    });

    const hideTitle =
        hasError ||
        tile.type === DashboardTileTypes.HEADING ||
        (tile.type !== DashboardTileTypes.MARKDOWN
            ? tile.properties.hideTitle
            : false);
    // SHUZI-PATCH
    const titleStyle = readTitleStyle(tile.properties);
    const titleCss = titleStyleCss(titleStyle);
    const shownTitle = resolveTitle(title, chartName);
    const belongsToDashboard: boolean =
        isDashboardChartTileType(tile) && !!tile.properties.belongsToDashboard;

    const isMarkdownTileTitleEmpty =
        tile.type === DashboardTileTypes.MARKDOWN && !title;

    const copyTileLink = useCopyTileLink(tile);
    const canCopyTileLink = !minimal && copyTileLink !== null;


    const canViewChart = !minimal && !isEditMode && !!titleHref;

    const hasMenuContent = isEditMode || !!extraMenuItems || canCopyTileLink;
    const isVerified = verification !== null && verification !== undefined;
    const hasHeaderContent =
        hasMenuContent || isVerified || hasNonMenuHeaderContent || canViewChart;

    const showHeaderActions =
        (containerHovered && !titleHovered && !chartHovered) ||
        isMenuOpen ||
        lockHeaderVisibility ||
        !!visibleHeaderElement;
    const menuItems = (
        <>
            {canCopyTileLink && (
                <Menu.Item
                    leftSection={<MantineIcon icon={IconLink} />}
                    onClick={copyTileLink}
                > <ShuziBiText i18nKey="lightdash:ui_copy_link_to_tile_18a3285f" /> </Menu.Item>
            )}
            {canCopyTileLink && (!!extraMenuItems || isEditMode) && (
                <Menu.Divider />
            )}
            {extraMenuItems}
            {isEditMode && extraMenuItems && <Menu.Divider />}
            {isEditMode && (
                <>
                    <Box>
                        <Menu.Item
                            leftSection={<MantineIcon icon={IconEdit} />}
                            onClick={() => setIsEditingTileContent(true)}
                        > <ShuziBiText i18nKey="lightdash:ui_edit_tile_content_b2a32340" /> </Menu.Item>
                    </Box>
                    {tabs && tabs.length > 1 && (
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconArrowAutofitContent} />
                            }
                            onClick={() => setIsMovingTabs(true)}
                        > <ShuziBiText i18nKey="lightdash:ui_move_to_another_tab_c1e59039" /> </Menu.Item>
                    )}
                    <Menu.Divider />
                    {belongsToDashboard ? (
                        <Menu.Item
                            color="red"
                            onClick={() =>
                                setIsDeletingChartThatBelongsToDashboard(true)
                            }
                        > <ShuziBiText i18nKey="lightdash:ui_delete_chart_615074a6" /> </Menu.Item>
                    ) : (
                        <Menu.Item
                            color="red"
                            leftSection={<MantineIcon icon={IconTrash} />}
                            onClick={() => onDelete(tile)}
                        > <ShuziBiText i18nKey="lightdash:ui_remove_tile_99f7ec3d" /> </Menu.Item>
                    )}
                </>
            )}
        </>
    );
    const useCompactActions = isPhoneLayout && mobileMenuItems !== undefined;
    const headerActions = useCompactActions ? (
        <FloatingActionsPill
            visible
            className={clsx('non-draggable', styles.tileTooltip)}
        >
            <Menu
                withArrow
                position="bottom-end"
                offset={4}
                arrowOffset={10}
                opened={isMenuOpen}
                onOpen={() => toggleMenu(true)}
                onClose={() => toggleMenu(false)}
            >
                <Menu.Dropdown>
                    {mobileMenuItems}
                    {mobileMenuItems && (canViewChart || hasMenuContent) && (
                        <Menu.Divider />
                    )}
                    {canViewChart && (
                        <Menu.Item
                            component="a"
                            href={titleHref}
                            target="_blank"
                            rel="noreferrer"
                            leftSection={
                                <MantineIcon icon={IconExternalLink} />
                            }
                        > <ShuziBiText i18nKey="lightdash:ui_view_chart_325c31fd" /> </Menu.Item>
                    )}
                    {canViewChart && hasMenuContent && <Menu.Divider />}
                    {menuItems}
                </Menu.Dropdown>

                <Menu.Target>
                    <ActionIcon
                        aria-label={getUiString('tileMenu.actions')}
                        size="sm"
                        style={{ position: 'relative', zIndex: 1 }}
                    >
                        <MantineIcon
                            data-testid="tile-icon-more-vertical"
                            icon={IconDotsVertical}
                        />
                    </ActionIcon>
                </Menu.Target>
            </Menu>
        </FloatingActionsPill>
    ) : hasHeaderContent ? (
        <FloatingActionsPill
            visible={showHeaderActions}
            className={clsx('non-draggable', styles.tileTooltip)}
        >
            {titleLeftIcon}

            {visibleHeaderElement && (
                <Group gap="xs" className="non-draggable">
                    {visibleHeaderElement}
                </Group>
            )}

            {extraHeaderElement}

            {isVerified && (
                <Tooltip
                    label={
                        verification?.verifiedBy
                            ? shuziBiTranslate("lightdash:template_6fb53d713c51", {v0: String(verification.verifiedBy.firstName), v1: String(verification.verifiedBy.lastName)})
                            : 'Verified'
                    }
                >
                    <IconCircleCheckFilled
                        size={14}
                        style={{
                            flexShrink: 0,
                            color: 'var(--mantine-color-green-6)',
                        }}
                    />
                </Tooltip>
            )}

            {canViewChart && (
                <Tooltip label={shuziBiTranslate("lightdash:ui_view_chart_325c31fd")}>
                    <ActionIcon
                        component="a"
                        size="sm"
                        href={titleHref}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={shuziBiTranslate("lightdash:ui_view_chart_325c31fd")}
                    >
                        <MantineIcon icon={IconExternalLink} />
                    </ActionIcon>
                </Tooltip>
            )}

            {hasMenuContent && (
                <Menu
                    withArrow
                    position="bottom-end"
                    offset={4}
                    arrowOffset={10}
                    opened={isMenuOpen}
                    onOpen={() => toggleMenu(true)}
                    onClose={() => toggleMenu(false)}
                >
                    <Menu.Dropdown>{menuItems}</Menu.Dropdown>

                    <Menu.Target>
                        <ActionIcon
                            aria-label={getUiString('tileMenu.actions')}
                            size="sm"
                            style={{
                                position: 'relative',
                                zIndex: 1,
                            }}
                        >
                            <MantineIcon
                                data-testid="tile-icon-more"
                                icon={IconDots}
                            />
                        </ActionIcon>
                    </Menu.Target>
                </Menu>
            )}
        </FloatingActionsPill>
    ) : null;

    return (
        <div ref={containerRef} className={styles.tileWrapper}>
            {containerHovered && isEditMode && !minimal && (
                <Paper
                    className={styles.dragHandleIcon}
                    pos="absolute"
                    shadow="sm"
                    top={-6}
                    left={-2}
                    px={5}
                    py={8}
                >
                    <MantineIcon icon={IconGripVertical} color="ldGray" />
                </Paper>
            )}

            <Card
                className={styles.tileCard}


                data-tour-scope="manage:Dashboard"
                data-tour-look="1"
                data-tour-after='[data-tour-anchor="add-charts-submit"]'
                data-tour-interactive="true"
                data-tour-label="Try resizing or moving the tile"
                data-tour-docs="explore/dashboards.mdx#add-an-existing-chart:p2:1"
                data-with-transparent-border={transparent}
                data-with-edit-mode={isEditMode}
                data-has-error={hasError}
                data-with-shadow={!isEditMode && !transparent}
                h="100%"
                p={transparent ? 0 : 12} // SHUZI-PATCH
                bg={transparent ? 'transparent' : 'var(--ld-color-tile)'}
                radius={isEditMode ? rem(4) : rem(12)}
            >
                <LoadingSkeletonOverlay

                    className={LOADING_CHART_OVERLAY_CLASS}
                    hasTitle={!hideTitle}
                    chartKind={chartKind}
                    visible={isLoading ?? false}
                />

                <Group
                    className={styles.headerContainer}
                    justify="flex-start"
                    align="center"
                    gap="xs"
                    data-is-edit-mode={isEditMode}
                    data-is-empty={isMarkdownTileTitleEmpty || hideTitle}
                    data-has-actions={hasHeaderContent}
                    style={{ fontSize: headerFontSize(titleStyle) }} // SHUZI-PATCH
                >
                    <Box className={styles.titleContainer}>
                        {minimal ? (
                            !hideTitle ? (
                                <Tooltip
                                    disabled={!description}
                                    label={
                                        <Text
                                            style={{ whiteSpace: 'pre-line' }}
                                            fz="sm"
                                        >
                                            {description}
                                        </Text>
                                    }
                                    position="top-start"
                                    maw={400}
                                >
                                    <Text
                                        fw={600}
                                        fz="inherit" // SHUZI-PATCH
                                        lh="inherit"
                                        style={titleCss} // SHUZI-PATCH
                                    >
                                        {shownTitle}
                                    </Text>
                                </Tooltip>
                            ) : (
                                <Box />
                            )
                        ) : (
                            <Tooltip
                                disabled={!description}
                                label={
                                    <Text
                                        style={{ whiteSpace: 'pre-line' }}
                                        fz="sm"
                                    >
                                        {description}
                                    </Text>
                                }
                                position="top-start"
                                maw={400}
                            >
                                {isEditMode ||
                                tile.type === DashboardTileTypes.MARKDOWN ? (
                                    <Text
                                        className={styles.tileTitle}
                                        data-hidden={hideTitle}
                                        // SHUZI-PATCH
                                        c={titleStyle.color ?? 'foreground'}
                                        style={titleCss}
                                    >
                                        {shownTitle}
                                    </Text>
                                ) : (
                                    <Text
                                        component="a"
                                        className={styles.tileTitle}
                                        data-hidden={hideTitle}
                                        data-hovered={titleHovered}
                                        href={titleHref}
                                        onMouseEnter={() =>
                                            setTitleHovered(true)
                                        }
                                        onMouseLeave={() =>
                                            setTitleHovered(false)
                                        }
                                        target="_blank"
                                        style={titleCss} // SHUZI-PATCH
                                    >
                                        {shownTitle}
                                    </Text>
                                )}
                            </Tooltip>
                        )}
                    </Box>
                    {headerActions}
                </Group>

                <Flex
                    className={clsx(
                        'non-draggable',
                        'sentry-block',
                        'ph-no-capture',
                        styles.chartContainer,
                    )}
                    data-full-width={fullWidth}
                    flex="1"
                    align={
                        tile.type === DashboardTileTypes.HEADING
                            ? 'center'
                            : undefined
                    }
                    onMouseEnter={
                        hideTitle
                            ? chartHoveredProps.handleMouseEnter
                            : undefined
                    }
                    onMouseLeave={
                        hideTitle
                            ? chartHoveredProps.handleMouseLeave
                            : undefined
                    }
                >
                    {children}
                </Flex>

                {isEditingTileContent &&
                    (tile.type === DashboardTileTypes.SAVED_CHART ||
                    tile.type === DashboardTileTypes.SQL_CHART ? (
                        <ChartUpdateModal
                            opened={isEditingTileContent}
                            tile={tile}
                            onClose={() => setIsEditingTileContent(false)}
                            onConfirm={(newTitle, newUuid, shouldHideTitle, newTitleStyle) => {
                                onEdit({
                                    ...tile,
                                    properties: {
                                        ...tile.properties,
                                        title: newTitle,
                                        savedChartUuid: newUuid,
                                        hideTitle: shouldHideTitle,
                                        titleStyle: storedTitleStyle(newTitleStyle), // SHUZI-PATCH
                                        titleSize: undefined, // SHUZI-PATCH
                                    },
                                });
                                setIsEditingTileContent(false);
                            }}
                            hideTitle={!!hideTitle}
                            originalTitle={chartName} // SHUZI-PATCH
                        />
                    ) : (
                        <TileUpdateModal
                            className="non-draggable"
                            opened={isEditingTileContent}
                            tile={tile}
                            onClose={() => setIsEditingTileContent(false)}
                            onConfirm={(newTile) => {
                                onEdit(newTile);
                                setIsEditingTileContent(false);
                            }}
                        />
                    ))}

                <DeleteChartTileThatBelongsToDashboardModal
                    className={'non-draggable'}
                    name={chartName ?? ''}
                    opened={isDeletingChartThatBelongsToDashboard}
                    onClose={() =>
                        setIsDeletingChartThatBelongsToDashboard(false)
                    }
                    onConfirm={() => {
                        onDelete(tile);
                        setIsDeletingChartThatBelongsToDashboard(false);
                    }}
                />

                <MoveTileToTabModal
                    className="non-draggable"
                    opened={isMovingTabs}
                    onConfirm={(newTile) => {
                        onEdit(newTile as T);
                        setIsMovingTabs(false);
                    }}
                    tabs={tabs}
                    tile={tile}
                    onClose={() => setIsMovingTabs(false)}
                />
            </Card>
        </div>
    );
};

export default TileBase;
