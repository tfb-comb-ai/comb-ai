// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    isDashboardChartTileType,
    isDashboardSqlChartTile,
    type ChartContent,
    type DashboardChartTile,
    type DashboardSqlChartTile,
} from '@lightdash/common';
import { Box, Button, Loader } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import { IconEye, IconEyeOff, IconPencil } from '@tabler/icons-react';
import uniqBy from 'lodash/uniqBy';
import { useEffect, useRef, useState } from 'react';
import { useChartSummariesV2 } from '../../../hooks/useChartSummariesV2';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import MantineIcon from '../../common/MantineIcon';
import MantineModal from '../../common/MantineModal';
import { SelectWithFooter } from '../../common/Select/SelectWithFooter';
import { groupComboboxItems } from '../../common/Select/utils';
import classes from './ChartUpdateModal.module.css';
import { TileTitleEditor } from '@/lightdash/adapter/tile-title-editor'; // SHUZI-PATCH
import { readTitleStyle } from '@/lightdash/adapter/tile-title'; // SHUZI-PATCH

interface ChartUpdateModalProps {
    opened: boolean;
    onClose: () => void;
    hideTitle: boolean;
    /* SHUZI-PATCH */
    originalTitle?: string;
    onConfirm?: (
        newTitle: string | undefined,
        newChartUuid: string,
        shouldHideTitle: boolean,
        newTitleStyle?: object, // SHUZI-PATCH
    ) => void;
    tile: DashboardChartTile | DashboardSqlChartTile;
}

const ChartUpdateModal = ({
    opened,
    onClose,
    onConfirm,
    hideTitle,
    originalTitle, // SHUZI-PATCH
    tile,
}: ChartUpdateModalProps) => {
const shuziBiLocale = shuziBiUseLocale();

const form = useForm({
        initialValues: {
            uuid: isDashboardSqlChartTile(tile)
                ? tile.properties.savedSqlUuid
                : tile.properties.savedChartUuid,
            title: tile.properties.title,
            hideTitle,
            titleStyle: readTitleStyle(tile.properties), // SHUZI-PATCH
        },
    });
    const projectUuid = useProjectUuid();
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [debouncedSearchQuery] = useDebouncedValue(searchQuery, 300);
    const selectScrollRef = useRef<HTMLDivElement>(null);
    const {
        data: chartPages,
        isInitialLoading,
        isFetching,
        hasNextPage,
        fetchNextPage,
    } = useChartSummariesV2(
        {
            projectUuid,
            page: 1,
            pageSize: 25,
            search: debouncedSearchQuery,
        },
        { keepPreviousData: true },
    );
    useEffect(() => {
        selectScrollRef.current?.scrollTo({
            top: selectScrollRef.current?.scrollHeight,
        });
    }, [chartPages]);



    const [savedCharts, setSavedQueries] = useState<ChartContent[]>([]);
    useEffect(() => {
        const allPages = chartPages?.pages.map((p) => p.data).flat() ?? [];

        setSavedQueries((previousState) =>
            uniqBy([...previousState, ...allPages], 'uuid'),
        );
    }, [chartPages?.pages]);

    const handleConfirm = form.onSubmit(
        ({
            title: newTitle,
            uuid: newChartUuid,
            hideTitle: shouldHideTitle,
            titleStyle: newTitleStyle, // SHUZI-PATCH
        }) => {
            if (newChartUuid) {
                onConfirm?.(newTitle, newChartUuid, shouldHideTitle, newTitleStyle);
            }
        },
    );

    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            icon={IconPencil}
            size="lg" // SHUZI-PATCH
            title={shuziBiTranslate("lightdash:ui_edit_tile_content_b2a32340")}
            modalRootProps={{ className: 'non-draggable' }}
            actions={
                <Button type="submit" form="edit-tile-content"> <ShuziBiText i18nKey="lightdash:ui_update_9f89304e" /> </Button>
            }
        >
            <form
                id="edit-tile-content"
                onSubmit={handleConfirm}
                name="Edit tile content"
            >
                {/* SHUZI-PATCH
 */}
                <Box mb="md">
                    <TileTitleEditor
                        canHide
                        original={originalTitle ?? tile.properties.chartName ?? ''}
                        value={{
                            title: form.values.title ?? '',
                            hideTitle: form.values.hideTitle,
                            titleStyle: form.values.titleStyle,
                        }}
                        onChange={(patch) =>
                            Object.entries(patch).forEach(([key, value]) =>
                                form.setFieldValue(key, value),
                            )
                        }
                    />
                </Box>
                {isDashboardChartTileType(tile) &&
                    tile.properties.belongsToDashboard && (
                        <SelectWithFooter
                            classNames={{ groupLabel: classes.groupLabel }}
                            id="savedChartUuid"
                            name="savedChartUuid"
                            label={shuziBiTranslate("lightdash:ui_select_chart_ae07df9d")}
                            radius="md"
                            data={groupComboboxItems(
                                (savedCharts || []).map(
                                    ({ uuid, name, space }) => ({
                                        value: uuid,
                                        label: name,
                                        group: space.name,
                                    }),
                                ),
                            )}
                            disabled={isInitialLoading}
                            comboboxProps={{ withinPortal: true }}
                            {...form.getInputProps('uuid')}
                            searchable
                            placeholder={shuziBiTranslate("lightdash:ui_search_9bf49121")}
                            nothingFoundMessage="No charts found"
                            clearable
                            searchValue={searchQuery}
                            onSearchChange={setSearchQuery}
                            maxDropdownHeight={300}
                            rightSection={
                                isFetching && <Loader size="xs" color="gray" />
                            }
                            scrollAreaProps={{ viewportRef: selectScrollRef }}
                            footer={
                                hasNextPage ? (
                                    <Button
                                        size="xs"
                                        variant="subtle"
                                        fullWidth
                                        onClick={async () => {
                                            await fetchNextPage();
                                        }}
                                        disabled={isFetching}
                                    > <ShuziBiText i18nKey="lightdash:ui_load_more_02175ed3" /> </Button>
                                ) : null
                            }
                        />
                    )}
            </form>
        </MantineModal>
    );
};

export default ChartUpdateModal;
