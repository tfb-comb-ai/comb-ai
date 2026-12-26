// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    capitalize,
    convertCustomMetricToLightdash,
    getCustomDimensionWriteBackError,
    getErrorMessage,
    isCustomBinDimension,
    isCustomDimension,
    NotImplementedError,
    type AdditionalMetric,
    type CustomDimension,
} from '@lightdash/common';
import {
    Button,
    Checkbox,
    Group,
    List,
    Paper,
    Stack,
    Text,
    Tooltip,
} from '@mantine/core';
import { IconGitBranch } from '@tabler/icons-react';
import * as yaml from 'js-yaml';
import { memo, useMemo, useState } from 'react';
import {
    explorerActions,
    useExplorerDispatch,
    useExplorerSelector,
} from '../../../features/explorer/store';
import { useProjectUuid } from '../../../hooks/useProjectUuid';
import Callout from '../../common/Callout';
import CodeBlock from '../../common/CodeBlock/CodeBlock';
import CollapsableCard from '../../common/CollapsableCard/CollapsableCard';
import MantineModal from '../../common/MantineModal';
import { PolymorphicGroupButton } from '../../common/PolymorphicGroupButton';
import { CreatedPullRequestModalContent } from './CreatedPullRequestModalContent';
import {
    useCustomDimensionsWriteBackPreview,
    useSupportsCustomFieldWriteBack,
    useIsNativeGitProject,
    useWriteBackCustomDimensions,
    useWriteBackCustomMetrics,
} from './hooks';
import { convertToDbt, getItemId, getItemLabel, match } from './utils';
import classes from './WriteBackModal.module.css';
import { BIN_ORDERING_WRITE_BACK_WARNING } from './writeBackSupport';

const prDisabledMessage =
    'Pull requests can only be opened for GitHub, GitLab or Bitbucket Cloud connected projects';
const texts = {
    customDimension: {
        name: 'custom dimension',
        baseName: 'dimension',
        prDisabled: prDisabledMessage,
    },
    customMetric: {
        name: 'custom metric',
        baseName: 'metric',
        prDisabled: prDisabledMessage,
    },
} as const;

const parseError = (
    error: unknown,
    type: 'customDimension' | 'customMetric',
): string => {
    const errorName = error instanceof Error ? error.name : 'unknown error';
    const errorTitle =
        error instanceof NotImplementedError
            ? `Unsupported ${texts[type].baseName} definition`
            : errorName;
    return `Error: ${errorTitle}\n${getErrorMessage(error)}`;
};

export const SingleItemModalContent = ({
    handleClose,
    item,
    projectUuid,
}: {
    handleClose: () => void;
    projectUuid: string;
    item: CustomDimension | AdditionalMetric;
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const type = match(
        item,
        () => 'customDimension' as const,
        () => 'customMetric' as const,
    );

    const {
        mutate: writeBackCustomDimension,
        data: writeBackCustomDimensionData,
        isLoading: writeBackCustomDimensionIsLoading,
    } = useWriteBackCustomDimensions(projectUuid!);
    const {
        mutate: writeBackCustomMetrics,
        data: writeBackCustomMetricsData,
        isLoading: writeBackCustomMetricsIsLoading,
    } = useWriteBackCustomMetrics(projectUuid!);

    const data = match(
        item,
        () => writeBackCustomDimensionData,
        () => writeBackCustomMetricsData,
    );

    const isLoading = match(
        item,
        () => writeBackCustomDimensionIsLoading,
        () => writeBackCustomMetricsIsLoading,
    );

    const [showDiff, setShowDiff] = useState(true);
    const supportsCustomFieldWriteBack =
        useSupportsCustomFieldWriteBack(projectUuid);
    const isNative = useIsNativeGitProject(projectUuid);
    const writeBackError = isCustomDimension(item)
        ? getCustomDimensionWriteBackError(item)
        : null;
    const customDimensionsForPreview = useMemo(
        () =>
            isCustomDimension(item) && !writeBackError
                ? [item]
                : ([] as CustomDimension[]),
        [item, writeBackError],
    );
    const previewQuery = useCustomDimensionsWriteBackPreview(
        projectUuid,
        customDimensionsForPreview,
    );
    const metricPreview = useMemo(() => {
        if (isCustomDimension(item)) return { code: '', error: null };
        try {
            const { key, value } = isNative
                ? {
                      key: item.name,
                      value: convertCustomMetricToLightdash(item),
                  }
                : convertToDbt(item);
            return { code: yaml.dump({ [key]: value }), error: null };
        } catch (e) {
            return { code: '', error: parseError(e, type) };
        }
    }, [item, type, isNative]);
    const previewError =
        writeBackError ??
        (previewQuery.error
            ? previewQuery.error.error.message
            : metricPreview.error);
    const previewCode = isCustomDimension(item)
        ? (previewQuery.data?.yaml ?? '')
        : metricPreview.code;

    if (data) {

        return (
            <CreatedPullRequestModalContent data={data} onClose={handleClose} />
        );
    }

    const disableErrorTooltip = supportsCustomFieldWriteBack && !previewError;

    const errorTooltipLabel = previewError || prDisabledMessage;

    const buttonDisabled =
        isLoading || previewQuery.isInitialLoading || !disableErrorTooltip;

    const itemLabel = getItemLabel(item);

    return (
        <MantineModal
            size="xl"
            opened={true}
            onClose={handleClose}
            title={shuziBiTranslate("lightdash:ui_write_back_to_project_d54fd817")}
            icon={IconGitBranch}
            description={shuziBiTranslate("lightdash:template_9821ccaef3c6", {v0: String(texts[type].name), v1: String(texts[type].baseName)})}
            actions={
                <Tooltip
                    label={errorTooltipLabel}
                    disabled={disableErrorTooltip}
                >
                    <div>
                        <Button
                            disabled={buttonDisabled}
                            size="xs"
                            onClick={() => {
                                if (!item) return;
                                match(
                                    item,
                                    (customDimension) =>
                                        writeBackCustomDimension([
                                            customDimension,
                                        ]),
                                    (customMetric) =>
                                        writeBackCustomMetrics([customMetric]),
                                );
                            }}
                        >
                            {isLoading
                                ? 'Creating pull request...'
                                : 'Open Pull Request'}
                        </Button>
                    </div>
                </Tooltip>
            }
        >
            <Stack>
                <Text fz="sm"> <ShuziBiText i18nKey="lightdash:ui_create_a_pull_request_in_your_project_s_git_repository_for_the_following_761a4607" /> {texts[type].name}:
                </Text>
                <List spacing="xs" pl="xs">
                    <List.Item fz="xs" ff="monospace">
                        {itemLabel}
                    </List.Item>
                </List>
                {isCustomBinDimension(item) && !previewError ? (
                    <Callout variant="info">
                        {BIN_ORDERING_WRITE_BACK_WARNING}
                    </Callout>
                ) : null}
                <CollapsableCard
                    isOpen={showDiff}
                    title={shuziBiTranslate("lightdash:template_f1737ffb5f12", {v0: String(texts[type].baseName)})}
                    onToggle={() => setShowDiff(!showDiff)}
                >
                    <Stack ml={36}>
                        <CodeBlock
                            code={
                                previewError ||
                                (previewQuery.isInitialLoading
                                    ? 'Generating warehouse-aware preview...'
                                    : previewCode)
                            }
                            language="yaml"
                            withLineNumbers
                        />
                    </Stack>
                </CollapsableCard>
            </Stack>
        </MantineModal>
    );
};

const MultipleItemsModalContent = ({
    handleClose,
    items,
    projectUuid,
}: {
    handleClose: () => void;
    projectUuid: string;
    items: CustomDimension[] | AdditionalMetric[];
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const type = match(
        items[0]!,
        () => 'customDimension' as const,
        () => 'customMetric' as const,
    );

    const {
        mutate: writeBackCustomDimension,
        data: writeBackCustomDimensionData,
        isLoading: writeBackCustomDimensionIsLoading,
    } = useWriteBackCustomDimensions(projectUuid!);
    const {
        mutate: writeBackCustomMetrics,
        data: writeBackCustomMetricsData,
        isLoading: writeBackCustomMetricsIsLoading,
    } = useWriteBackCustomMetrics(projectUuid!);

    const data = match(
        items[0]!,
        () => writeBackCustomDimensionData,
        () => writeBackCustomMetricsData,
    );

    const isLoading = match(
        items[0]!,
        () => writeBackCustomDimensionIsLoading,
        () => writeBackCustomMetricsIsLoading,
    );

    const supportsCustomFieldWriteBack =
        useSupportsCustomFieldWriteBack(projectUuid);
    const isNative = useIsNativeGitProject(projectUuid);

    const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);

    const selectedItems = useMemo(
        () => items.filter((item) => selectedItemIds.includes(getItemId(item))),
        [items, selectedItemIds],
    );

    const selectedCustomDimensions = useMemo(
        () => selectedItems.filter(isCustomDimension) as CustomDimension[],
        [selectedItems],
    );
    const previewQuery = useCustomDimensionsWriteBackPreview(
        projectUuid,
        selectedCustomDimensions,
    );
    const metricPreview = useMemo(() => {
        if (selectedItems.length === 0 || selectedCustomDimensions.length > 0)
            return { code: '', error: null };
        try {
            const code = yaml.dump(
                (selectedItems as AdditionalMetric[])
                    .map((item) => {
                        const { key, value } = isNative
                            ? {
                                  key: item.name,
                                  value: convertCustomMetricToLightdash(item),
                              }
                            : convertToDbt(item);
                        return { [key]: value };
                    })
                    .reduce((acc, curr) => ({ ...acc, ...curr }), {}),
            );
            return { code, error: null };
        } catch (e) {
            return { code: '', error: parseError(e, type) };
        }
    }, [selectedCustomDimensions.length, selectedItems, type, isNative]);
    const previewError = previewQuery.error
        ? previewQuery.error.error.message
        : metricPreview.error;
    const previewCode =
        selectedCustomDimensions.length > 0
            ? (previewQuery.data?.yaml ?? '')
            : metricPreview.code;

    if (data) {

        return (
            <CreatedPullRequestModalContent data={data} onClose={handleClose} />
        );
    }

    const disableErrorTooltip =
        supportsCustomFieldWriteBack &&
        selectedItemIds.length > 0 &&
        !previewError;

    const errorTooltipLabel = previewError
        ? previewError
        : !supportsCustomFieldWriteBack
          ? prDisabledMessage
          : `Select ${texts[type].baseName}s to open a pull request`;

    const buttonDisabled =
        isLoading ||
        previewQuery.isInitialLoading ||
        !disableErrorTooltip ||
        selectedItemIds.length === 0;
    return (
        <MantineModal
            size="auto"
            opened={true}
            onClose={handleClose}
            title={shuziBiTranslate("lightdash:ui_write_back_to_project_d54fd817")}
            icon={IconGitBranch}
            description={shuziBiTranslate("lightdash:template_1c41ee2f79cd", {v0: String(texts[type].baseName)})}
            actions={
                <Tooltip
                    label={errorTooltipLabel}
                    disabled={disableErrorTooltip}
                >
                    <div>
                        <Button
                            disabled={buttonDisabled}
                            size="xs"
                            onClick={() => {
                                if (!items || selectedItems.length === 0)
                                    return;

                                match(
                                    items[0],
                                    () =>
                                        writeBackCustomDimension(
                                            selectedItems as CustomDimension[],
                                        ),
                                    () =>
                                        writeBackCustomMetrics(
                                            selectedItems as AdditionalMetric[],
                                        ),
                                );
                            }}
                        >
                            {isLoading
                                ? 'Creating pull request...'
                                : 'Open Pull Request'}
                        </Button>
                    </div>
                </Tooltip>
            }
        >
            <Group align="flex-start" h="305px">
                <Stack w="30%" h="100%">
                    <Text> <ShuziBiText i18nKey="lightdash:ui_available_277e2626" /> {texts[type].name}<ShuziBiText i18nKey="lightdash:ui_s_09c78343" />{selectedItemIds.length}{' '} <ShuziBiText i18nKey="lightdash:ui_selected_94f3f84b" /> </Text>

                    <Stack
                        h="100%"
                        p="sm"
                        style={{
                            border: '1px solid var(--mantine-color-ldGray-3)',
                            borderRadius: '4px',
                            overflowY: 'auto',
                        }}
                    >
                        {items.map((item) => {
                            const itemId = getItemId(item);
                            const itemLabel = getItemLabel(item);
                            const itemWriteBackError = isCustomDimension(item)
                                ? getCustomDimensionWriteBackError(item)
                                : null;
                            return (
                                <Tooltip
                                    label={itemWriteBackError || itemLabel}
                                    key={itemId}
                                    position="right"
                                >
                                    <PolymorphicGroupButton
                                        wrap="nowrap"
                                        key={itemId}
                                        disabled={!!itemWriteBackError}
                                        onClick={() => {
                                            if (itemWriteBackError) return;
                                            setSelectedItemIds(
                                                !selectedItemIds.includes(
                                                    itemId,
                                                )
                                                    ? [
                                                          ...selectedItemIds,
                                                          itemId,
                                                      ]
                                                    : selectedItemIds.filter(
                                                          (name) =>
                                                              name !== itemId,
                                                      ),
                                            );
                                        }}
                                    >
                                        <Checkbox
                                            size="xs"
                                            disabled={!!itemWriteBackError}
                                            checked={selectedItemIds.includes(
                                                itemId,
                                            )}
                                        />
                                        <Text truncate="end">{itemLabel}</Text>
                                    </PolymorphicGroupButton>
                                </Tooltip>
                            );
                        })}
                    </Stack>
                </Stack>
                <Stack w="calc(70% - 18px)" h="100%">
                    <Text>
                        {capitalize(texts[type].baseName)} <ShuziBiText i18nKey="lightdash:ui_yaml_to_be_created_8a6dfda7" /> </Text>
                    {selectedCustomDimensions.some(isCustomBinDimension) ? (
                        <Callout variant="info">
                            {BIN_ORDERING_WRITE_BACK_WARNING}
                        </Callout>
                    ) : null}
                    <Paper h="100%" className={classes.previewPane}>
                        <CodeBlock
                            code={
                                previewError ||
                                (previewQuery.isInitialLoading
                                    ? 'Generating warehouse-aware preview...'
                                    : previewCode)
                            }
                            language="yaml"
                            withCopyButton={previewCode !== ''}
                        />
                    </Paper>
                </Stack>
            </Group>
        </MantineModal>
    );
};

export const WriteBackModal = memo(() => {
    const { isOpen, items } = useExplorerSelector(
        (state) => state.explorer.modals.writeBack,
    );
    const dispatch = useExplorerDispatch();

    const projectUuid = useProjectUuid();

    const toggleModal = () => dispatch(explorerActions.toggleWriteBackModal());

    if (!isOpen) {
        return null;
    }

    if (!items || items.length === 0) {
        console.error(new Error('No items to write back'));
        return null;
    }

    if (items && items.length === 1) {
        return (
            <SingleItemModalContent
                handleClose={toggleModal}
                item={items[0]}
                projectUuid={projectUuid!}
            />
        );
    }

    return (
        <MultipleItemsModalContent
            handleClose={toggleModal}
            projectUuid={projectUuid!}
            items={items}
        />
    );
});
