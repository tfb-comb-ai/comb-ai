// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { subject } from '@casl/ability';
import { Button, Group, Text, ActionIcon, Tooltip } from '@mantine/core';
import { IconCode, IconPlus } from '@tabler/icons-react';
import { memo, useCallback, useMemo, type FC } from 'react';
import {
    explorerActions,
    selectAdditionalMetrics,
    selectCustomDimensions,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../../../features/explorer/store';
import { useProjectUuid } from '../../../../../hooks/useProjectUuid';
import useApp from '../../../../../providers/App/useApp';
import useTracking from '../../../../../providers/Tracking/useTracking';
import { EventName } from '../../../../../types/Events';
import MantineIcon from '../../../../common/MantineIcon';
import DocumentationHelpButton from '../../../../DocumentationHelpButton';
import { getCustomDimensionsForWriteBack } from '../../../WriteBackModal/writeBackSupport';
import { TreeSection, type SectionHeaderItem } from './types';

interface VirtualSectionHeaderProps {
    item: SectionHeaderItem;
}





const VirtualSectionHeaderComponent: FC<VirtualSectionHeaderProps> = ({
    item,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const { label, color, depth, tableName, treeSection, helpButton } =
        item.data;
    const projectUuid = useProjectUuid();
    const { user } = useApp();
    const { track } = useTracking();
    const dispatch = useExplorerDispatch();


    const additionalMetrics = useExplorerSelector(selectAdditionalMetrics);
    const allCustomDimensions = useExplorerSelector(selectCustomDimensions);


    const allAdditionalMetrics = useMemo(
        () => additionalMetrics?.filter((metric) => metric.baseDimensionName),
        [additionalMetrics],
    );

    const canManageCustomFields = user.data?.ability?.can(
        'manage',
        subject('CustomFields', {
            organizationUuid: user.data.organizationUuid,
            projectUuid,
        }),
    );

    const customDimensionsToWriteBack = useMemo(
        () =>
            getCustomDimensionsForWriteBack(
                allCustomDimensions,
                !!canManageCustomFields,
            ),
        [allCustomDimensions, canManageCustomFields],
    );

    const handleAddCustomDimension = useCallback(() => {
        dispatch(
            explorerActions.toggleCustomDimensionModal({
                isEditing: false,
                table: tableName,
                item: undefined,
            }),
        );
    }, [dispatch, tableName]);

    const handleWriteBackCustomMetrics = useCallback(() => {
        if (projectUuid && user.data?.organizationUuid) {
            track({
                name: EventName.WRITE_BACK_FROM_CUSTOM_METRIC_HEADER_CLICKED,
                properties: {
                    userId: user.data.userUuid,
                    projectId: projectUuid,
                    organizationId: user.data.organizationUuid,
                    customMetricsCount: allAdditionalMetrics?.length || 0,
                    customDimensionsCount: 0,
                },
            });
        }
        dispatch(
            explorerActions.toggleWriteBackModal({
                items: allAdditionalMetrics,
            }),
        );
    }, [projectUuid, user.data, allAdditionalMetrics, dispatch, track]);

    const handleWriteBackCustomDimensions = useCallback(() => {
        if (projectUuid && user.data?.organizationUuid) {
            track({
                name: EventName.WRITE_BACK_FROM_CUSTOM_DIMENSION_HEADER_CLICKED,
                properties: {
                    userId: user.data.userUuid,
                    projectId: projectUuid,
                    organizationId: user.data.organizationUuid,
                    customMetricsCount: 0,
                    customDimensionsCount:
                        customDimensionsToWriteBack?.length || 0,
                },
            });
        }
        dispatch(
            explorerActions.toggleWriteBackModal({
                items: customDimensionsToWriteBack || [],
            }),
        );
    }, [projectUuid, user.data, customDimensionsToWriteBack, dispatch, track]);



    const pl = useMemo(() => {
        return depth ? `${depth * 20}px` : undefined;
    }, [depth]);

    const showAddButton =
        treeSection === TreeSection.Dimensions && canManageCustomFields;

    const showWriteBackCustomMetrics =
        treeSection === TreeSection.CustomMetrics &&
        allAdditionalMetrics &&
        allAdditionalMetrics.length > 0;

    const showWriteBackCustomDimensions =
        treeSection === TreeSection.CustomDimensions &&
        customDimensionsToWriteBack.length > 0;

    return (
        <Group mt="sm" mb="xs" pl={pl} pr="sm" justify="space-between">
            <Group gap="xs">
                <Text fz="sm" fw={600} c={color}>
                    {label}
                </Text>
                {helpButton && (
                    <DocumentationHelpButton
                        href={helpButton.href}
                        tooltipProps={{
                            label: helpButton.tooltipText,
                            multiline: true,
                        }}
                    />
                )}
            </Group>

            <Group gap="xs">
                {showAddButton && (
                    <Tooltip
                        label={shuziBiTranslate("lightdash:ui_add_a_custom_dimension_with_sql_2f3b81e5")}
                        position="left"
                    >
                        <Button
                            variant="subtle"
                            size="compact-xs"
                            leftSection={<MantineIcon icon={IconPlus} />}
                            onClick={handleAddCustomDimension}
                            data-testid="VirtualSectionHeader/AddCustomDimensionButton"

                            data-tour-anchor="add-custom-dimension"
                            data-tour-hint="Add a custom dimension"
                        > <ShuziBiText i18nKey="lightdash:ui_add_c5573507" /> </Button>
                    </Tooltip>
                )}

                {showWriteBackCustomMetrics && (
                    <Tooltip label={shuziBiTranslate("lightdash:ui_write_back_custom_metrics_38f2ddd6")}>
                        <ActionIcon
                            onClick={handleWriteBackCustomMetrics}
                            data-testid="VirtualSectionHeader/WriteBackCustomMetricsButton"
                        >
                            <MantineIcon icon={IconCode} />
                        </ActionIcon>
                    </Tooltip>
                )}

                {showWriteBackCustomDimensions && (
                    <Tooltip label={shuziBiTranslate("lightdash:ui_write_back_custom_dimensions_f9741227")}>
                        <ActionIcon
                            onClick={handleWriteBackCustomDimensions}
                            data-testid="VirtualSectionHeader/WriteBackCustomDimensionsButton"
                        >
                            <MantineIcon icon={IconCode} />
                        </ActionIcon>
                    </Tooltip>
                )}
            </Group>
        </Group>
    );
};

const VirtualSectionHeader = memo(VirtualSectionHeaderComponent);
VirtualSectionHeader.displayName = 'VirtualSectionHeader';

export default VirtualSectionHeader;
