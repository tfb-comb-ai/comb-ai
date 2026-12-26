// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import {
    hasCustomBinDimension,
    isCustomDimension,
    isDimension,
    isField,
    isFilterableField,
    type ResultValue,
} from '@lightdash/common';
import { Menu } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { IconCopy, IconStack } from '@tabler/icons-react';
import mapValues from 'lodash/mapValues';
import { useCallback, useMemo, type FC } from 'react';
import useToaster from '../../hooks/toaster/useToaster';
import { useProjectUuid } from '../../hooks/useProjectUuid';
import { useAccount } from '../../hooks/user/useAccount';
import { Can } from '../../providers/Ability';
import useApp from '../../providers/App/useApp';
import useTracking from '../../providers/Tracking/useTracking';
import { EventName } from '../../types/Events';
import MantineIcon from '../common/MantineIcon';
import { type CellContextMenuProps } from '../common/Table/types';
import QuickFilterMenuItems from '../Explorer/QuickFilterMenuItems';
import UrlMenuItems from '../Explorer/ResultsCard/UrlMenuItems';
import { useVisualizationContext } from '../LightdashVisualization/useVisualizationContext';
import DrillDownMenuItem from '../MetricQueryData/DrillDownMenuItem';
import { useMetricQueryDataContext } from '../MetricQueryData/useMetricQueryDataContext';

const CellContextMenu: FC<Pick<CellContextMenuProps, 'cell'>> = ({ cell }) => {
const shuziBiLocale = shuziBiUseLocale();

    const { openUnderlyingDataModal, metricQuery, tableName } =
        useMetricQueryDataContext();
    const { isEditMode, hasExplorerStore } = useVisualizationContext();
    const { showToastSuccess } = useToaster();
    const meta = cell.column.columnDef.meta;
    const item = meta?.item;

    const value: ResultValue = useMemo(
        () => cell.getValue()?.value || {},
        [cell],
    );
    const fieldValues = useMemo(
        () => mapValues(cell.row.original, (v) => v?.value) || {},
        [cell],
    );

    const { track } = useTracking();
    const { user } = useApp();
    const { data: account } = useAccount();
    const projectUuid = useProjectUuid();
    const isEmbedded = account?.isJwtUser() === true;
    const organizationUuid =
        user.data?.organizationUuid ?? account?.organization.organizationUuid;
    const drillDownPermission = subject(
        'Explore',
        isEmbedded
            ? {
                  organizationUuid,
                  projectUuid,
                  exploreNames: [tableName],
              }
            : {
                  organizationUuid: user.data?.organizationUuid,
                  projectUuid,
              },
    );
    const clipboard = useClipboard({ timeout: 200 });

    const handleCopyToClipboard = useCallback(() => {
        clipboard.copy(value.formatted);
        showToastSuccess({ title: shuziBiTranslate("lightdash:ui_copied_to_clipboard_e287255d") });
    }, [clipboard, showToastSuccess, value.formatted, shuziBiLocale]);

    const handleViewUnderlyingData = useCallback(() => {
        openUnderlyingDataModal({
            item,
            value,
            fieldValues,
        });
        track({
            name: EventName.VIEW_UNDERLYING_DATA_CLICKED,
            properties: {
                organizationId: organizationUuid,
                userId: user?.data?.userUuid,
                projectId: projectUuid,
            },
        });
    }, [
        fieldValues,
        item,
        openUnderlyingDataModal,
        projectUuid,
        track,
        organizationUuid,
        user?.data?.userUuid,
        value,
    ]);

    return (
        <>
            {item &&
            value.raw !== undefined &&
            value.raw !== null &&
            isField(item) ? (
                <UrlMenuItems urls={item.urls} cell={cell} />
            ) : null}

            {isField(item) && (item.urls || []).length > 0 && <Menu.Divider />}

            <Menu.Item
                leftSection={
                    <MantineIcon icon={IconCopy} size="md" fillOpacity={0} />
                }
                onClick={handleCopyToClipboard}
            > <ShuziBiText i18nKey="lightdash:ui_copy_value_1c8434d7" /> </Menu.Item>

            {item &&
                !isDimension(item) &&
                !isCustomDimension(item) &&
                !hasCustomBinDimension(metricQuery) && (
                    <Can
                        I="view"
                        this={subject('UnderlyingData', {
                            organizationUuid,
                            projectUuid: projectUuid,
                        })}
                    >
                        <Menu.Item
                            leftSection={
                                <MantineIcon icon={IconStack} size="md" />
                            }
                            onClick={handleViewUnderlyingData}
                        > <ShuziBiText i18nKey="lightdash:native_tileMenu_viewUnderlyingData" /> </Menu.Item>
                    </Can>
                )}

            <Can
                I="manage"
                this={subject('Explore', {
                    organizationUuid: user.data?.organizationUuid,
                    projectUuid: projectUuid,
                })}
            >
                {isEditMode &&
                    hasExplorerStore &&
                    item &&
                    isFilterableField(item) && (
                        <QuickFilterMenuItems item={item} value={value} />
                    )}
            </Can>
            <Can I="view" this={drillDownPermission}>{/* SHUZI-PATCH */}
                <DrillDownMenuItem
                    item={item}
                    fieldValues={fieldValues}
                    pivotReference={meta?.pivotReference}
                    trackingData={{
                        organizationId: organizationUuid,
                        userId: user?.data?.userUuid,
                        projectId: projectUuid,
                    }}
                />
            </Can>
        </>
    );
};

export default CellContextMenu;
