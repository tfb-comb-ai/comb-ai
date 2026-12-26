// @ts-nocheck
// SHUZI-I18N:
import { biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { getAppDisplayName, type DataAppViz } from '@lightdash/common';
import {
    Box,
    CloseButton,
    Combobox,
    Group,
    InputBase,
    Loader,
    ScrollArea,
    Text,
    useCombobox,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
    IconCode,
    IconLayoutGrid,
    IconPlus,
    IconPuzzle,
    type Icon as TablerIcon,
} from '@tabler/icons-react';
import { useMemo, useState, type FC } from 'react';
import { useDataAppVisualizations } from '../../../features/chartTypes/hooks/useDataAppVisualizations';
import { getChartTypeIcon } from '../../../features/chartTypes/utils/chartTypeIcons';
import MantineIcon from '../../common/MantineIcon';
import {
    BUILT_IN_GROUP,
    BUILT_IN_VEGA_DESCRIPTION,
    BUILT_IN_VEGA_LABEL,
    fromOptionValue,
    PROJECT_GROUP,
    toOptionValue,
    type CustomChartTypeOption,
} from './customChartTypeOption';

type Props = {
    projectUuid: string;


    selected: CustomChartTypeOption | null;

    selectedDataAppViz: DataAppViz | null;
    disabled: boolean;
    onSelectVega: () => void;


    onSelectProjectType: (dataAppViz: DataAppViz) => void;

    onClear: (() => void) | null;

    onCreateNew: (() => void) | null;

    onBrowseGallery: (() => void) | null;
};

type CustomChartTypeItem = {
    value: string;
    label: string;
    description: string;
    icon: TablerIcon;
};

const CREATE_NEW_CHART_TYPE_OPTION_VALUE = '__create_new_chart_type__';
const CREATE_LABEL = 'Create new chart type';
const BROWSE_GALLERY_OPTION_VALUE = '__browse_gallery__';
const BROWSE_LABEL = 'Browse chart types';

const fieldSummary = (dataAppViz: DataAppViz): string => {
    const count = dataAppViz.schema?.fields.length ?? 0;
    return `${count} field${count === 1 ? '' : 's'}`;
};

const toItem = (dataAppViz: DataAppViz): CustomChartTypeItem => ({
    value: toOptionValue({
        kind: 'projectType',
        dataAppVizUuid: dataAppViz.dataAppVizUuid,
    }),
    label: getAppDisplayName(dataAppViz.name, dataAppViz.dataAppVizUuid),
    description: dataAppViz.description || fieldSummary(dataAppViz),
    icon: getChartTypeIcon(dataAppViz.icon),
});

const VEGA_ITEM: CustomChartTypeItem = {
    value: toOptionValue({ kind: 'builtInVega' }),
    label: BUILT_IN_VEGA_LABEL,
    description: BUILT_IN_VEGA_DESCRIPTION,
    icon: IconCode,
};

const matchesSearch = (item: CustomChartTypeItem, search: string): boolean =>
    item.label.toLowerCase().includes(search.trim().toLowerCase());










const CustomChartTypePicker: FC<Props> = ({
    projectUuid,
    selected,
    selectedDataAppViz,
    disabled,
    onSelectVega,
    onSelectProjectType,
    onClear,
    onCreateNew,
    onBrowseGallery,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const combobox = useCombobox({
        onDropdownClose: () => combobox.resetSelectedOption(),
    });



    const [search, setSearch] = useState<string | null>(null);

    const selectedLabel =
        selected === null
            ? null
            : selected.kind === 'builtInVega'
              ? BUILT_IN_VEGA_LABEL
              : selectedDataAppViz
                ? getAppDisplayName(
                      selectedDataAppViz.name,
                      selectedDataAppViz.dataAppVizUuid,
                  )
                : null;


    const [debouncedSearch] = useDebouncedValue(search ?? '', 300);

    const { data, isInitialLoading, isFetching, error } =
        useDataAppVisualizations(projectUuid, debouncedSearch);



    const dataAppVizsByUuid = useMemo(() => {
        const byUuid = new Map<string, DataAppViz>();
        if (selectedDataAppViz) {
            byUuid.set(selectedDataAppViz.dataAppVizUuid, selectedDataAppViz);
        }
        for (const page of data?.pages ?? []) {
            for (const viz of page.data) byUuid.set(viz.dataAppVizUuid, viz);
        }
        return byUuid;
    }, [data?.pages, selectedDataAppViz]);

    const projectItems = useMemo(() => {
        const dataAppVizs = data?.pages.flatMap((page) => page.data) ?? [];
        const items = dataAppVizs.map(toItem);


        if (
            selectedDataAppViz &&
            !items.some(
                (i) =>
                    i.value ===
                    toOptionValue({
                        kind: 'projectType',
                        dataAppVizUuid: selectedDataAppViz.dataAppVizUuid,
                    }),
            )
        ) {
            items.unshift(toItem(selectedDataAppViz));
        }
        return items;
    }, [data?.pages, selectedDataAppViz]);

    const builtInItems = matchesSearch(VEGA_ITEM, debouncedSearch)
        ? [VEGA_ITEM]
        : [];
    const hasOptions = builtInItems.length > 0 || projectItems.length > 0;

    const handleSubmit = (value: string) => {
        combobox.closeDropdown();


        setSearch(null);
        if (value === CREATE_NEW_CHART_TYPE_OPTION_VALUE) {
            onCreateNew?.();
            return;
        }
        if (value === BROWSE_GALLERY_OPTION_VALUE) {
            onBrowseGallery?.();
            return;
        }
        const option = fromOptionValue(value);
        if (!option) return;
        if (option.kind === 'builtInVega') {
            onSelectVega();
            return;
        }
        const picked = dataAppVizsByUuid.get(option.dataAppVizUuid);
        if (picked) onSelectProjectType(picked);
    };

    const renderItem = (item: CustomChartTypeItem) => (
        <Combobox.Option
            key={item.value}
            value={item.value}
            active={item.value === (selected ? toOptionValue(selected) : null)}
        >
            <Group gap="xs" wrap="nowrap">
                <MantineIcon icon={item.icon} />
                <Box>
                    <Text size="sm">{item.label}</Text>
                    <Text size="xs" c="dimmed" lineClamp={2}>
                        {item.description}
                    </Text>
                </Box>
            </Group>
        </Combobox.Option>
    );

    const isClearable = onClear !== null && selected !== null && !disabled;



    const selectedIcon =
        selected === null
            ? IconPuzzle
            : selected.kind === 'builtInVega'
              ? IconCode
              : getChartTypeIcon(selectedDataAppViz?.icon ?? null);

    const decoration =
        isFetching && !isInitialLoading ? (
            <Loader size={14} />
        ) : isClearable ? (
            <CloseButton
                size="sm"
                variant="transparent"
                aria-label={shuziBiTranslate("lightdash:ui_clear_custom_chart_type_6d9c2db7")}

                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                    setSearch(null);
                    combobox.closeDropdown();
                    onClear();
                }}
            />
        ) : (
            <Combobox.Chevron />
        );

    return (
        <Combobox store={combobox} onOptionSubmit={handleSubmit}>
            <Combobox.Target targetType="input">
                <InputBase
                    disabled={disabled}
                    value={search === null ? (selectedLabel ?? '') : search}
                    placeholder={shuziBiTranslate("lightdash:ui_search_custom_chart_types_7d9c926a")}
                    leftSection={<MantineIcon icon={selectedIcon} />}
                    rightSection={decoration}
                    rightSectionPointerEvents={isClearable ? 'auto' : 'none'}
                    onChange={(event) => {
                        setSearch(event.currentTarget.value);
                        combobox.openDropdown();
                        combobox.resetSelectedOption();
                    }}
                    onFocus={() => combobox.openDropdown()}
                    onBlur={() => {
                        combobox.closeDropdown();
                        setSearch(null);
                    }}
                    onClick={() => combobox.openDropdown()}
                />
            </Combobox.Target>

            <Combobox.Dropdown hidden={disabled}>
                <Combobox.Options>
                    <ScrollArea.Autosize mah={250} type="scroll">
                        {builtInItems.length > 0 && (
                            <Combobox.Group label={BUILT_IN_GROUP}>
                                {builtInItems.map(renderItem)}
                            </Combobox.Group>
                        )}
                        {projectItems.length > 0 && (
                            <Combobox.Group label={PROJECT_GROUP}>
                                {projectItems.map(renderItem)}
                            </Combobox.Group>
                        )}
                        {!hasOptions && (
                            <Combobox.Empty>
                                {error
                                    ? 'Failed to load custom chart types'
                                    : 'No custom chart types match your search'}
                            </Combobox.Empty>
                        )}
                    </ScrollArea.Autosize>



                    {(onCreateNew !== null || onBrowseGallery !== null) && (
                        <Combobox.Footer>
                            {onCreateNew !== null && (
                                <Combobox.Option
                                    value={CREATE_NEW_CHART_TYPE_OPTION_VALUE}
                                >
                                    <Group gap="xs" wrap="nowrap">
                                        <MantineIcon icon={IconPlus} />
                                        <Text size="sm" truncate="end">
                                            {CREATE_LABEL}
                                        </Text>
                                    </Group>
                                </Combobox.Option>
                            )}
                            {onBrowseGallery !== null && (
                                <Combobox.Option
                                    value={BROWSE_GALLERY_OPTION_VALUE}
                                >
                                    <Group gap="xs" wrap="nowrap">
                                        <MantineIcon icon={IconLayoutGrid} />
                                        <Text size="sm" truncate="end">
                                            {BROWSE_LABEL}
                                        </Text>
                                    </Group>
                                </Combobox.Option>
                            )}
                        </Combobox.Footer>
                    )}
                </Combobox.Options>
            </Combobox.Dropdown>
        </Combobox>
    );
};

export default CustomChartTypePicker;
