// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    ContentType,
    getAppDisplayName,
    type ApiContentResponse,
    type ApiError,
    type DashboardDataAppTileProperties,
} from '@lightdash/common';
import { Loader, Select, Stack, Text, TextInput } from '@mantine/core';
import { type UseFormReturnType } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query-v4';
import { useMemo, useState } from 'react';
import { lightdashApi } from '../../../api';
import { useProjectUuid } from '../../../hooks/useProjectUuid';

interface DataAppTileFormProps {
    form: UseFormReturnType<DashboardDataAppTileProperties['properties']>;
}

const DATA_APP_PICKER_PAGE_SIZE = 100;

const fetchDataAppContent = (projectUuid: string, search: string) => {
    const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';
    return lightdashApi<ApiContentResponse['results']>({
        version: 'v2',
        url: `/content?projectUuids=${projectUuid}&contentTypes=${ContentType.DATA_APP}&dataAppVizsFilter=exclude&pageSize=${DATA_APP_PICKER_PAGE_SIZE}&page=1${searchParam}`,
        method: 'GET',
        body: undefined,
    });
};

const useProjectDataApps = (projectUuid: string | undefined, search: string) =>
    useQuery<ApiContentResponse['results'], ApiError>({
        queryKey: ['data-app-picker', projectUuid, search],
        queryFn: () => fetchDataAppContent(projectUuid!, search),
        enabled: !!projectUuid,
        keepPreviousData: true,
    });

const DataAppTileForm = ({ form }: DataAppTileFormProps) => {
const shuziBiLocale = shuziBiUseLocale();

    const projectUuid = useProjectUuid();
    const [searchValue, setSearchValue] = useState('');
    const [debouncedSearch] = useDebouncedValue(searchValue, 300);
    const { data, isLoading, isFetching, error } = useProjectDataApps(
        projectUuid,
        debouncedSearch,
    );

    const options = useMemo(() => {
        if (!data) return [];
        return data.data
            .filter((item) => item.contentType === ContentType.DATA_APP)
            .map((item) => ({
                value: item.uuid,
                label: getAppDisplayName(item.name, item.uuid),
            }));
    }, [data]);

    return (
        <Stack gap="md">
            <TextInput
                label={shuziBiTranslate("lightdash:ui_title_eaf7576f")}
                placeholder={shuziBiTranslate("lightdash:ui_tile_title_17c7254d")}
                required
                {...form.getInputProps('title')}
            />

            <Select
                label={shuziBiTranslate("lightdash:ui_data_app_47c843e6")}
                description={shuziBiTranslate("lightdash:ui_only_apps_that_were_moved_to_a_space_can_be_added_to_a_dashboard_05776256")}
                placeholder={isLoading ? 'Loading apps...' : 'Pick a data app'}
                searchable
                required
                data={options}
                disabled={isLoading || !!error}
                searchValue={searchValue}
                onSearchChange={setSearchValue}
                rightSection={
                    isLoading || isFetching ? <Loader size="xs" /> : undefined
                }
                nothingFoundMessage="No matching data apps"






                value={form.values.appUuid || null}
                onChange={(value) => form.setFieldValue('appUuid', value ?? '')}
                error={form.errors.appUuid}
            />

            {error && (
                <Text c="red" size="sm"> <ShuziBiText i18nKey="lightdash:ui_failed_to_load_apps_8f5ff28b" /> </Text>
            )}
        </Stack>
    );
};

export default DataAppTileForm;
