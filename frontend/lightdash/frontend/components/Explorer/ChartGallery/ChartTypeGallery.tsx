// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    FeatureFlags,
    isOfficialChartType,
    type DataAppViz,
} from '@lightdash/common';
import {
    ActionIcon,
    Box,
    Button,
    Group,
    Loader,
    Menu,
    ScrollArea,
    Stack,
    Text,
    TextInput,
    Tooltip,
    UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
    IconArrowRight,
    IconDots,
    IconFilePencil,
    IconPlus,
    IconPuzzle,
    IconSearch,
} from '@tabler/icons-react';
import clsx from 'clsx';
import { useEffect, useId, useMemo, useRef, useState, type FC } from 'react';
import { useCanCreateDataApp } from '../../../features/apps/hooks/useCanCreateDataApp';
import { useCanEditDataAppChecker } from '../../../features/apps/hooks/useCanEditDataApp';
import ChartTypeLibraryModal from '../../../features/chartTypes/components/ChartTypeLibraryModal';
import { useChartTypesEnabled } from '../../../features/chartTypes/hooks/useChartTypesEnabled';
import { useDataAppVisualizations } from '../../../features/chartTypes/hooks/useDataAppVisualizations';
import {
    explorerActions,
    useExplorerDispatch,
} from '../../../features/explorer/store';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import { useServerFeatureFlag } from '../../../hooks/useServerOrClientFeatureFlag';
import { CHART_GALLERY_SEARCH_ID } from '../../common/ChartGallery/ChartGalleryContext';
import MantineIcon from '../../common/MantineIcon';
import { isDataAppVizVisualizationConfig } from '../../LightdashVisualization/types';
import { useVisualizationContext } from '../../LightdashVisualization/useVisualizationContext';
import { useSelectProjectChartType } from '../../VisualizationConfigs/CustomChartType/useSelectProjectChartType';
import classes from './ChartTypeGallery.module.css';
import {
    projectChartTypeItem,
    useChartTypeOptions,
    type ChartTypeOption,
} from './useChartTypeOptions';




const MAX_UNCOLLAPSED_PROJECT_TYPES = 6;
const COLLAPSED_PROJECT_TYPES_SHOWN = MAX_UNCOLLAPSED_PROJECT_TYPES - 1;

export type ChartTypeGalleryItem = Omit<ChartTypeOption, 'id'> & {
    key: string;
    disabled: boolean;

    description: string | null;

    installed: boolean;
    onConfigure: (() => void) | null;

    onEdit: (() => void) | null;
};

type ChartTypeIconProps = Pick<ChartTypeOption, 'icon' | 'rotatedIcon'> & {
    small?: boolean;
};

const ChartTypeIcon: FC<ChartTypeIconProps> = ({
    icon,
    rotatedIcon,
    small,
}) => (
    <MantineIcon
        className={classes.icon}
        data-rotated={rotatedIcon}
        icon={icon}
        size={small ? 'md' : 'xl'}
        stroke={1.5}
    />
);

export const ChartTypeThumbnail: FC<ChartTypeIconProps> = ({
    small,
    ...props
}) => (
    <Box className={classes.thumbnail} data-small={small}>
        <ChartTypeIcon small={small} {...props} />
    </Box>
);

export type ChartTypeGallerySection = {
    label: string;
    items: ChartTypeGalleryItem[];
    emptyMessage: string;

    loading: boolean;
    errorMessage: string | null;
    onRetry: (() => void) | null;
    onLoadMore: (() => void) | null;

    moreCount: number;
    loadingMore: boolean;

    onCreateNew: (() => void) | null;

    onFindNew: (() => void) | null;
};

const GalleryCard: FC<{ item: ChartTypeGalleryItem }> = ({ item }) => {
const shuziBiLocale = shuziBiUseLocale();


    const labelRef = useRef<HTMLParagraphElement>(null);
    const [isLabelClamped, setIsLabelClamped] = useState(false);
    const [isMenuOpened, setIsMenuOpened] = useState(false);
    useEffect(() => {
        const label = labelRef.current;
        if (!label) return;
        const measure = () =>
            setIsLabelClamped(
                label.scrollHeight > label.clientHeight + 1 ||
                    label.scrollWidth > label.clientWidth + 1,
            );
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(label);
        return () => observer.disconnect();
    }, [item.label]);

    const tooltipLabel = isLabelClamped ? item.label : null;
    const showsConfigure = item.selected && item.onConfigure !== null;

    return (
        <Box className={classes.cardWrapper} data-menu-open={isMenuOpened}>
            <Tooltip
                label={
                    <>
                        {tooltipLabel !== null ? (
                            <Text fz="xs" fw={600}>
                                {tooltipLabel}
                            </Text>
                        ) : null}
                        {item.description !== null ? (
                            <Text fz="xs">{item.description}</Text>
                        ) : null}
                    </>
                }
                position="top"
                openDelay={500}
                color="dark"
                events={{ hover: true, focus: true, touch: false }}
                disabled={tooltipLabel === null && item.description === null}
                maw={300}
            >
                <UnstyledButton
                    className={classes.card}
                    data-selected={item.selected}
                    aria-pressed={item.selected}
                    disabled={item.disabled}
                    onClick={
                        showsConfigure && item.onConfigure !== null
                            ? item.onConfigure
                            : item.select
                    }
                >
                    <Box className={classes.cardIcon}>
                        <ChartTypeIcon
                            icon={item.icon}
                            rotatedIcon={item.rotatedIcon}
                        />
                    </Box>


                    <Box className={classes.cardLabelSlot}>
                        <Text
                            ref={labelRef}
                            fz="xs"
                            fw={500}
                            lh={1.2}
                            lineClamp={showsConfigure ? undefined : 2}
                            truncate={showsConfigure ? 'end' : undefined}
                        >
                            {item.label}
                        </Text>
                    </Box>
                </UnstyledButton>
            </Tooltip>


            {item.installed ? (
                <Tooltip
                    label={shuziBiTranslate("lightdash:ui_installed_from_the_chart_type_library_64d8b760")}
                    position="top"
                    openDelay={500}
                >
                    <Box
                        className={classes.installedBadge}
                        role="img"
                        aria-label={shuziBiTranslate("lightdash:ui_installed_from_the_chart_type_library_64d8b760")}
                    >
                        <MantineIcon icon={IconPuzzle} size={12} stroke={1.5} />
                    </Box>
                </Tooltip>
            ) : null}
            {showsConfigure && item.onConfigure !== null ? (
                <Button
                    className={classes.cardConfigureAction}
                    variant="default"
                    size="compact-xs"
                    rightSection={
                        <MantineIcon icon={IconArrowRight} size={14} />
                    }
                    aria-label={shuziBiTranslate("lightdash:template_1ea11a99c4ff", {v0: String(item.label)})}
                    disabled={item.disabled}
                    onClick={item.onConfigure}
                > <ShuziBiText i18nKey="lightdash:ui_configure_4dc1bc1a" /> </Button>
            ) : null}
            {item.onEdit !== null ? (
                <Menu
                    opened={isMenuOpened}
                    onChange={setIsMenuOpened}
                    position="bottom-start"
                    withArrow
                    arrowPosition="center"
                    offset={-4}
                    closeOnItemClick
                >
                    <Menu.Target>
                        <Tooltip
                            label={shuziBiTranslate("lightdash:template_5057a73d4a15", {v0: String(item.label)})}
                            position="top"
                            openDelay={500}
                        >
                            <ActionIcon
                                className={classes.cardMoreActions}
                                size={24}
                                aria-label={shuziBiTranslate("lightdash:template_5057a73d4a15", {v0: String(item.label)})}
                                disabled={item.disabled}
                            >
                                <MantineIcon icon={IconDots} size={16} />
                            </ActionIcon>
                        </Tooltip>
                    </Menu.Target>
                    <Menu.Dropdown>
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconFilePencil} size={16} />
                            }
                            onClick={item.onEdit}
                        > <ShuziBiText i18nKey="lightdash:ui_edit_chart_type_d55d36c7" /> </Menu.Item>
                    </Menu.Dropdown>
                </Menu>
            ) : null}
        </Box>
    );
};

const SectionEmpty: FC<{ message: string }> = ({ message }) => (
    <Text fz="xs" c="dimmed">
        {message}
    </Text>
);

const SectionBody: FC<{ section: ChartTypeGallerySection }> = ({ section }) => {
const shuziBiLocale = shuziBiUseLocale();

    const gridRef = useRef<HTMLDivElement | null>(null);
    const pendingFocusIndex = useRef<number | null>(null);
    const itemCount = section.items.length;






    useEffect(() => {
        const index = pendingFocusIndex.current;
        if (index === null) return;
        pendingFocusIndex.current = null;
        if (itemCount === 0) return;
        gridRef.current
            ?.querySelectorAll<HTMLButtonElement>(`.${classes.card}`)
            [Math.min(index, itemCount - 1)]?.focus();
    }, [itemCount]);




    if (section.loading && section.items.length === 0) {
        return (
            <Group gap="xs" role="status">
                <Loader size="xs" />
                <Text fz="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_loading_chart_types_112c0d7d" /> </Text>
            </Group>
        );
    }
    const errorNotice =
        section.errorMessage !== null ? (
            <Group justify="space-between" wrap="nowrap" role="alert">
                <Text fz="xs" c="red">
                    {section.errorMessage}
                </Text>
                {section.onRetry !== null ? (
                    <Button
                        variant="subtle"
                        size="compact-xs"
                        onClick={section.onRetry}
                    > <ShuziBiText i18nKey="lightdash:ui_retry_ef217ee7" /> </Button>
                ) : null}
            </Group>
        ) : null;
    if (section.items.length === 0 && errorNotice !== null) {
        return errorNotice;
    }
    if (
        section.items.length === 0 &&
        section.onCreateNew === null &&
        section.onFindNew === null
    ) {
        return <SectionEmpty message={section.emptyMessage} />;
    }
    return (
        <>
            {section.items.length === 0 ? (
                <SectionEmpty message={section.emptyMessage} />
            ) : null}
            <Box ref={gridRef} className={classes.grid}>
                {section.items.map((item) => (
                    <GalleryCard key={item.key} item={item} />
                ))}



                {section.onLoadMore !== null ? (
                    <UnstyledButton
                        className={clsx(classes.card, classes.moreCard)}
                        aria-label={shuziBiTranslate("lightdash:template_fdb3b938c37d", {v0: String(section.moreCount)})}
                        disabled={section.loadingMore}
                        onClick={() => {
                            pendingFocusIndex.current = section.items.length;
                            section.onLoadMore?.();
                        }}
                    >
                        <Box className={classes.cardIcon}>
                            {section.loadingMore ? (
                                <Loader size="sm" color="ldGray.6" />
                            ) : (
                                <MantineIcon
                                    className={classes.icon}
                                    icon={IconDots}
                                    size="xl"
                                    stroke={1.5}
                                    color="dimmed"
                                />
                            )}
                        </Box>
                        <Text
                            className={classes.cardLabel}
                            fz="xs"
                            fw={500}
                            lh={1.2}
                        >
                            +{section.moreCount} <ShuziBiText i18nKey="lightdash:ui_more_8b52f27c" /> </Text>
                    </UnstyledButton>
                ) : null}


                {section.onCreateNew !== null ? (
                    <UnstyledButton
                        className={clsx(classes.card, classes.createCard)}
                        aria-label={shuziBiTranslate("lightdash:ui_create_new_chart_type_8ee888ef")}
                        onClick={section.onCreateNew}
                    >
                        <Box className={classes.cardIcon}>
                            <MantineIcon
                                className={classes.icon}
                                icon={IconPlus}
                                size="xl"
                                stroke={1.5}
                                color="dimmed"
                            />
                        </Box>
                        <Text
                            className={classes.cardLabel}
                            fz="xs"
                            fw={500}
                            lh={1.2}
                        > <ShuziBiText i18nKey="lightdash:ui_new_chart_type_d83e4059" /> </Text>
                    </UnstyledButton>
                ) : null}


                {section.onFindNew !== null ? (
                    <UnstyledButton
                        className={clsx(classes.card, classes.createCard)}
                        aria-label={shuziBiTranslate("lightdash:ui_find_new_chart_types_b48255a8")}
                        onClick={section.onFindNew}
                    >
                        <Box className={classes.cardIcon}>
                            <MantineIcon
                                className={classes.icon}
                                icon={IconPlus}
                                size="xl"
                                stroke={1.5}
                                color="dimmed"
                            />
                        </Box>
                        <Text
                            className={classes.cardLabel}
                            fz="xs"
                            fw={500}
                            lh={1.2}
                        > <ShuziBiText i18nKey="lightdash:ui_find_new_chart_types_b48255a8" /> </Text>
                    </UnstyledButton>
                ) : null}
            </Box>
            {errorNotice}
        </>
    );
};



const GallerySection: FC<{ section: ChartTypeGallerySection }> = ({
    section,
}) => {
    const labelId = useId();
    return (
        <Stack gap="xs" role="group" aria-labelledby={labelId}>
            <Text id={labelId} fz="xs" fw={600} c="dimmed">
                {section.label}
            </Text>

            <SectionBody section={section} />
        </Stack>
    );
};

type GalleryProps = {
    search: string;
    onSearchChange: (search: string) => void;
    sections: ChartTypeGallerySection[];

    disabledReason: string | null;
};

export const ChartTypeGallery: FC<GalleryProps> = ({
    search,
    onSearchChange,
    sections,
    disabledReason,
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Stack className={classes.root} gap="md">
        <TextInput
            id={CHART_GALLERY_SEARCH_ID}
            size="xs"
            value={search}
            onChange={(event) => onSearchChange(event.currentTarget.value)}
            placeholder={shuziBiTranslate("lightdash:ui_search_the_gallery_a278eecb")}
            leftSection={<MantineIcon icon={IconSearch} />}
            aria-label={shuziBiTranslate("lightdash:ui_search_chart_types_3584b253")}
        />



        {disabledReason !== null ? (
            <Text fz="xs" c="dimmed" role="status">
                {disabledReason}
            </Text>
        ) : null}

        <ScrollArea
            className={classes.scrollArea}
            offsetScrollbars
            scrollbars="y"
            type="hover"
            scrollbarSize={8}
            classNames={{ content: classes.scrollContent }}
        >
            <Stack gap="lg" pb="xs">
                {sections.map((section) => (
                    <GallerySection key={section.label} section={section} />
                ))}
            </Stack>
        </ScrollArea>
    </Stack>
); };

type ExplorerChartTypeGalleryProps = {
    onConfigure: () => void;
};

const ExplorerChartTypeGallery: FC<ExplorerChartTypeGalleryProps> = ({
    onConfigure,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const dispatch = useExplorerDispatch();
    const [search, setSearch] = useState('');
    const [debouncedSearch] = useDebouncedValue(search, 300);
    const [showAllProjectTypes, setShowAllProjectTypes] = useState(false);
    const [isLibraryOpen, setIsLibraryOpen] = useState(false);
    const [pendingInstalledUuid, setPendingInstalledUuid] = useState<
        string | null
    >(null);
    const dataAppsEnabled =
        useServerFeatureFlag(FeatureFlags.EnableDataApps).data?.enabled ===
        true;
    const libraryEnabled =
        useServerFeatureFlag(FeatureFlags.ChartTypeRegistry).data?.enabled ===
        true;
    const { enabled: chartTypesEnabled } = useChartTypesEnabled();
    const {
        data,
        isInitialLoading,
        error,
        refetch,
        hasNextPage,
        fetchNextPage,
        isFetchingNextPage,
    } = useDataAppVisualizations(
        chartTypesEnabled ? projectUuid : undefined,
        debouncedSearch,
    );
    const canCreateChartType = useCanCreateDataApp(projectUuid);
    const canEditChartType = useCanEditDataAppChecker(projectUuid);
    const { visualizationConfig, itemsMap } = useVisualizationContext();
    const selectProjectChartType = useSelectProjectChartType();
    const { disabled, options, vegaOption } = useChartTypeOptions();

    const projectTypes = useMemo(
        () => data?.pages.flatMap((page) => page.data) ?? [],
        [data?.pages],
    );


    useEffect(() => {
        if (pendingInstalledUuid === null) return;
        const installed = projectTypes.find(
            (viz) => viz.dataAppVizUuid === pendingInstalledUuid,
        );
        if (installed === undefined) return;
        setPendingInstalledUuid(null);
        selectProjectChartType(installed, itemsMap ?? {});
    }, [pendingInstalledUuid, projectTypes, selectProjectChartType, itemsMap]);
    const selectedProjectUuid = isDataAppVizVisualizationConfig(
        visualizationConfig,
    )
        ? visualizationConfig.chartConfig.dataAppVizUuid
        : null;
    const matchesBuiltInSearch = (option: ChartTypeOption) =>
        option.label.toLowerCase().includes(debouncedSearch.toLowerCase());

    const builtInItems: ChartTypeGalleryItem[] = [...options, vegaOption]
        .filter(matchesBuiltInSearch)
        .map(({ id, ...option }) => ({
            ...option,
            key: id,
            disabled,
            description: null,
            installed: false,
            onEdit: null,
            select: option.select,
            onConfigure: option.selected ? onConfigure : null,
        }));
    const toProjectItem = (dataAppViz: DataAppViz): ChartTypeGalleryItem => {
        const { label, icon, rotatedIcon } = projectChartTypeItem(dataAppViz);
        const select = () => {


            if (selectedProjectUuid !== dataAppViz.dataAppVizUuid) {
                selectProjectChartType(dataAppViz, itemsMap ?? {});
            }
        };
        return {
            key: dataAppViz.dataAppVizUuid,
            label,
            description:
                dataAppViz.description ||
                `${dataAppViz.schema?.fields.length ?? 0} fields`,
            installed: isOfficialChartType(dataAppViz),
            icon,
            rotatedIcon,
            selected: selectedProjectUuid === dataAppViz.dataAppVizUuid,
            disabled,
            select,
            onConfigure:
                selectedProjectUuid === dataAppViz.dataAppVizUuid
                    ? onConfigure
                    : null,
            onEdit:
                dataAppsEnabled &&
                canEditChartType(dataAppViz) &&
                !isOfficialChartType(dataAppViz)
                    ? () =>
                          dispatch(
                              explorerActions.startChartTypeAuthoring({
                                  dataAppVizUuid: dataAppViz.dataAppVizUuid,
                              }),
                          )
                    : null,
        };
    };
    const customItems = projectTypes
        .filter((viz) => !isOfficialChartType(viz))
        .map(toProjectItem);
    const installedItems = projectTypes
        .filter(isOfficialChartType)
        .map(toProjectItem);





    const selectedCustomIdx = customItems.findIndex((item) => item.selected);
    const collapseCustomTypes =
        !showAllProjectTypes &&
        debouncedSearch === '' &&
        customItems.length > MAX_UNCOLLAPSED_PROJECT_TYPES &&
        selectedCustomIdx < COLLAPSED_PROJECT_TYPES_SHOWN;
    const visibleCustomItems = collapseCustomTypes
        ? customItems.slice(0, COLLAPSED_PROJECT_TYPES_SHOWN)
        : customItems;



    const totalProjectTypes =
        data?.pages.at(-1)?.pagination?.totalResults ?? projectTypes.length;
    const unfetchedCount = hasNextPage
        ? Math.max(totalProjectTypes - projectTypes.length, 1)
        : 0;

    const onCreateNew =
        dataAppsEnabled && canCreateChartType
            ? () =>
                  dispatch(
                      explorerActions.startChartTypeAuthoring({
                          dataAppVizUuid: null,
                      }),
                  )
            : null;



    const onFindNew =
        libraryEnabled && projectUuid !== undefined
            ? () => setIsLibraryOpen(true)
            : null;





    const remoteStateOnCustom = dataAppsEnabled;
    const hasRemoteState = isInitialLoading || Boolean(error);
    const showCustomSection =
        customItems.length > 0 ||
        onCreateNew !== null ||
        (remoteStateOnCustom && hasRemoteState);


    const showInstalledTail =
        installedItems.length > 0 || (!remoteStateOnCustom && hasRemoteState);
    const fetchMoreOnBuiltIn = showInstalledTail && hasNextPage === true;

    const customSection: ChartTypeGallerySection = {
        label: shuziBiTranslate("lightdash:ui_custom_f22813ad"),
        items: visibleCustomItems,
        loading: isInitialLoading && remoteStateOnCustom,
        errorMessage:
            error && remoteStateOnCustom
                ? 'Failed to load custom chart types'
                : null,
        emptyMessage: debouncedSearch
            ? 'No custom chart types match your search'
            : 'No custom chart types yet',
        onRetry: error && remoteStateOnCustom ? () => void refetch() : null,
        onLoadMore: collapseCustomTypes
            ? () => setShowAllProjectTypes(true)
            : hasNextPage && !fetchMoreOnBuiltIn
              ? () => void fetchNextPage()
              : null,
        moreCount: collapseCustomTypes
            ? customItems.length -
              visibleCustomItems.length +
              (fetchMoreOnBuiltIn ? 0 : unfetchedCount)
            : fetchMoreOnBuiltIn
              ? 0
              : unfetchedCount,
        loadingMore: isFetchingNextPage && !fetchMoreOnBuiltIn,
        onCreateNew,
        onFindNew: null,
    };

    const sections: ChartTypeGallerySection[] = [
        ...(chartTypesEnabled && showCustomSection ? [customSection] : []),
        {
            label: shuziBiTranslate("lightdash:ui_built_in_01d6cc31"),
            items: [...builtInItems, ...installedItems],
            emptyMessage: 'No chart types match your search',
            loading: isInitialLoading && !remoteStateOnCustom,
            errorMessage:
                error && !remoteStateOnCustom
                    ? 'Failed to load installed chart types'
                    : null,
            onRetry:
                error && !remoteStateOnCustom ? () => void refetch() : null,
            onLoadMore: fetchMoreOnBuiltIn ? () => void fetchNextPage() : null,
            moreCount: fetchMoreOnBuiltIn ? unfetchedCount : 0,
            loadingMore: isFetchingNextPage && fetchMoreOnBuiltIn,
            onCreateNew: null,
            onFindNew,
        },
    ];

    return (
        <>
            <ChartTypeGallery
                search={search}
                onSearchChange={setSearch}
                sections={sections}
                disabledReason={
                    disabled ? 'Run your query to pick a chart type.' : null
                }
            />
            {isLibraryOpen && projectUuid !== undefined ? (
                <ChartTypeLibraryModal
                    projectUuid={projectUuid}
                    onClose={() => setIsLibraryOpen(false)}

                    onInstalled={(appUuid) => {
                        setPendingInstalledUuid(appUuid);
                        setIsLibraryOpen(false);
                    }}
                />
            ) : null}
        </>
    );
};

export default ExplorerChartTypeGallery;
