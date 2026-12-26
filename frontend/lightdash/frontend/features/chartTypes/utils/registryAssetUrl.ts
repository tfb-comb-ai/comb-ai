// @ts-nocheck
import { type ChartRegistryEntry } from '@lightdash/common';
import { type ColorScheme } from '../../../theme/colors';




export const registryAssetUrl = (path: string): string =>
    `/api/v1/ee/chart-registry/assets?path=${encodeURIComponent(path)}`;


export const registryThumbnailPath = (
    item: Pick<ChartRegistryEntry, 'thumbnail' | 'thumbnailDark'>,
    colorScheme: ColorScheme,
): string | null =>
    colorScheme === 'dark'
        ? (item.thumbnailDark ?? item.thumbnail)
        : item.thumbnail;
