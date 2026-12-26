// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import { getErrorMessage, type ApiAppVersionSummary } from '@lightdash/common';
import {
    ActionIcon,
    Anchor,
    Box,
    Button,
    Pill,
    Stack,
    Group,
    Loader,
    Text,
    Tooltip,
    UnstyledButton,
} from '@mantine/core';
import {
    IconArrowUp,
    IconCamera,
    IconPlugConnected,
    IconPlayerStop,
    IconX,
} from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query-v4';
import {
    forwardRef,
    useCallback,
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
    type ClipboardEventHandler,
    type DragEventHandler,
} from 'react';
import MantineIcon from '../../../components/common/MantineIcon';
import { ComposerSubmitButton } from '../../../components/common/PromptComposer/ComposerSubmitButton';
import PromptComposer, {
    type PromptComposerHandle,
} from '../../../components/common/PromptComposer/PromptComposer';
import useToaster from '../../../hooks/toaster/useToaster';
import useApp from '../../../providers/App/useApp';
import {
    ModelPicker,
    SelectedAttachmentSection,
    type SelectedConnection,
} from '../../apps/AppResourcePicker';
import AppVersionNarration from '../../apps/components/AppVersionNarration';
import { ElementPickerButton } from '../../apps/components/ElementPickerButton';
import { ElementRefPill } from '../../apps/components/ElementRefPill';
import { SampleDataButton } from '../../apps/components/SampleDataButton';
import { type ClarificationRound } from '../../apps/hooks/useClarificationRound';
import { type DataAppModelSelection } from '../../apps/hooks/useDataAppModelSelection';
import { type UseElementPickerResult } from '../../apps/hooks/useElementPicker';
import { elementRefKey } from '../../apps/utils/elementRefs';
import {
    hasVersionNarration,
    type AppVersionNarrationData,
} from '../../apps/utils/versionNarration';
import { useAppExternalConnections } from '../../externalConnections/hooks/useAppExternalConnections';
import { ThemePicker } from '../../organizationDesigns/components/ThemePicker';
import { useOrganizationDesigns } from '../../organizationDesigns/hooks/useOrganizationDesigns';
import {
    type DataAppVizBuildState,
    type VizBuildRequest,
} from '../hooks/useDataAppVizBuild';
import { useVizComposerAttachments } from '../hooks/useVizComposerAttachments';
import { normalizeVizBuildContext } from '../utils/vizBuildContext';
import classes from './BuilderPromptBar.module.css';
import ChartTypeComposerActions, {
    type ComposerPanel,
} from './ChartTypeComposerActions';
import ClarifyingQuestions from './ClarifyingQuestions';
import { type SavedChartSourceControls } from './savedChartSource';
import SavedChartSourceChip from './SavedChartSourceChip';

type Props = {
    projectUuid: string;

    composerAppUuid: string;

    sessionKey: string;
    hasVersions: boolean;
    isNewChart: boolean;
    latestVersion: ApiAppVersionSummary | null;
    isBuilding: boolean;
    buildingPrompt: string | null;
    elapsed: string | null;
    latestReadyVersion: number | null;
    build: DataAppVizBuildState;
    onCancelBuild: (() => void) | null;
    narration: AppVersionNarrationData;
    modelSelection: DataAppModelSelection;

    buildContext?: VizBuildRequest['context'];


    savedChartSource?: SavedChartSourceControls | null;


    includeSampleData: boolean;
    onIncludeSampleDataChange: (included: boolean) => void;
    elementPicker?: UseElementPickerResult;
    onCaptureScreenshot?: () => Promise<File>;

    clarification: ClarificationRound<VizBuildRequest>;
};

type QueuedPrompt = {
    id: number;
    request: VizBuildRequest;
    sourceIdentity: string | null;
};

export type BuilderPromptBarHandle = {

    setPrompt: (text: string) => void;
};

const QueuedPromptRow = ({
    item,
    state,
    canInterrupt,
    onEdit,
    onRemove,
    onSendNow,
}: {
    item: QueuedPrompt;
    state: 'queued' | 'next' | 'sending';
    canInterrupt: boolean;
    onEdit: () => void;
    onRemove: () => void;
    onSendNow: () => void;
}) => { const shuziBiLocale = shuziBiUseLocale(); return (
    <Box
        className={`${classes.stackRow} ${classes.queuedPrompt}`}
        data-state={state}
        role="listitem"
    >
        {state === 'sending' && <Loader size={12} color="ldGray.6" />}
        <UnstyledButton
            className={classes.queuedPromptText}
            aria-label={shuziBiTranslate("lightdash:template_73f9bf43e8d8", {v0: String(item.request.description)})}
            onClick={onEdit}
            disabled={state === 'sending'}
        >
            <Text fz="xs" lineClamp={1}>
                {item.request.description}
            </Text>
        </UnstyledButton>
        <Text className={classes.queueState} fz="xs">
            {state === 'sending'
                ? 'Sending…'
                : state === 'next'
                  ? 'Next up'
                  : 'Queued'}
        </Text>
        {state === 'queued' && canInterrupt && (
            <Anchor
                component="button"
                type="button"
                size="xs"
                fw={500}
                onClick={onSendNow}
            > <ShuziBiText i18nKey="lightdash:ui_send_now_f7362d4a" /> </Anchor>
        )}
        {state !== 'sending' && (
            <ActionIcon
                color="ldGray"
                size="xs"
                aria-label={shuziBiTranslate("lightdash:template_80c39c8f6fa9", {v0: String(item.request.description)})}
                onClick={onRemove}
            >
                <MantineIcon icon={IconX} size={14} />
            </ActionIcon>
        )}
    </Box>
); };

const PromptPill = forwardRef<BuilderPromptBarHandle, Props>(
    function PromptPill(
        {
            projectUuid,
            composerAppUuid,
            hasVersions,
            isNewChart,
            latestVersion,
            isBuilding,
            buildingPrompt,
            elapsed,
            latestReadyVersion,
            build,
            onCancelBuild,
            narration,
            modelSelection,
            clarification,
            buildContext,
            savedChartSource = null,
            includeSampleData,
            onIncludeSampleDataChange,
            elementPicker,
            onCaptureScreenshot,
        },
        ref,
    ) {
const shuziBiLocale = shuziBiUseLocale();

        const attachments = useVizComposerAttachments({
            projectUuid,
            appUuid: composerAppUuid,
        });
        const composerRef = useRef<PromptComposerHandle>(null);
        const fileInputRef = useRef<HTMLInputElement>(null);
        const nextQueueId = useRef(0);
        const editingPrompt = useRef<QueuedPrompt | null>(null);
        const clarifyingSourceIdentity = useRef<string | null>(null);
        const interruptPending = useRef(false);
        const queuePausedByStop = useRef(false);
        const lastHandledReadyVersion = useRef(latestReadyVersion);
        const [isEmpty, setIsEmpty] = useState(true);
        const [queuedPrompts, setQueuedPrompts] = useState<QueuedPrompt[]>([]);
        const [sendingPrompt, setSendingPrompt] = useState<QueuedPrompt | null>(
            null,
        );
        const [interruptNext, setInterruptNext] = useState<QueuedPrompt | null>(
            null,
        );
        const [selectedConnections, setSelectedConnections] = useState<
            SelectedConnection[]
        >([]);
        const [isCapturingScreenshot, setIsCapturingScreenshot] =
            useState(false);
        const queryClient = useQueryClient();
        const { health } = useApp();
        const canIncludeSampleData =
            health.data?.dataApps.sampleDataEnabled !== false &&
            Boolean(buildContext?.sampleRows?.length);
        const sourceIdentity = savedChartSource?.sourceIdentity ?? null;
        const { showToastError } = useToaster();
        const [composerPanel, setComposerPanel] = useState<ComposerPanel>(null);
        const { data: linkedConnections = [] } = useAppExternalConnections(
            projectUuid,
            hasVersions ? composerAppUuid : undefined,
        );
        const pendingConnections = selectedConnections.filter(
            (connection) =>
                !linkedConnections.some(
                    (link) =>
                        link.connection.externalConnectionUuid ===
                        connection.externalConnectionUuid,
                ),
        );
        const deselectConnection = (uuid: string) =>
            setSelectedConnections((current) =>
                current.filter(
                    (connection) => connection.externalConnectionUuid !== uuid,
                ),
            );
        const themesQuery = useOrganizationDesigns();
        const themes = themesQuery.data ?? [];
        const [newThemeUuid, setNewThemeUuid] = useState<
            string | null | undefined
        >();
        const savedDesign = latestVersion?.resources?.design ?? null;
        const initialThemeUuid =
            newThemeUuid !== undefined
                ? newThemeUuid
                : (themes.find((theme) => theme.isDefault)?.designUuid ?? null);
        const selectedThemeUuid = isNewChart
            ? initialThemeUuid
            : (savedDesign?.designUuid ?? null);
        const themeName =
            themesQuery.isError && isNewChart
                ? 'Themes unavailable'
                : themesQuery.isLoading && isNewChart
                  ? 'Loading themes…'
                  : selectedThemeUuid === null
                    ? 'No theme'
                    : (themes.find(
                          (theme) => theme.designUuid === selectedThemeUuid,
                      )?.name ??
                      (savedDesign?.designUuid === selectedThemeUuid
                          ? savedDesign.name
                          : 'Selected theme'));


        useEffect(() => {
            if (!hasVersions) return;
            void queryClient.invalidateQueries({
                queryKey: [
                    'app-external-connections',
                    projectUuid,
                    composerAppUuid,
                ],
            });
        }, [
            composerAppUuid,
            hasVersions,
            latestReadyVersion,
            projectUuid,
            queryClient,
        ]);

        useImperativeHandle(ref, () => ({
            setPrompt: (text) => {
                editingPrompt.current = null;
                composerRef.current?.clear();
                composerRef.current?.insertContent([{ type: 'text', text }]);
            },
        }));

        const canSubmit =
            !attachments.isUploading && (!isNewChart || themesQuery.isSuccess);
        const sendBuild = build.send;
        const buildError = build.error;
        const cancelActiveBuild = interruptNext
            ? build.interrupt
            : onCancelBuild;
        const isCancelling = build.isCancelling;

        const handleSubmit = () => {
            const description = composerRef.current?.getText().trim() ?? '';
            if (!description || !canSubmit) return;
            const editing = editingPrompt.current;
            const sendSampleData = canIncludeSampleData && includeSampleData;
            const context = normalizeVizBuildContext(
                buildContext,
                sendSampleData,
            );
            const request: VizBuildRequest = {
                description,
                fileIds:
                    attachments.fileIds.length > 0
                        ? attachments.fileIds
                        : (editing?.request.fileIds ?? []),
                ...modelSelection.modelRequest,
                clarifications: [],
                externalConnections: selectedConnections,
                ...(sendSampleData ? { includeSampleData: true } : {}),
                ...(context ? { context } : {}),
                ...(isNewChart && !isBuilding && themesQuery.isSuccess
                    ? { designUuid: initialThemeUuid }
                    : {}),
            };
            const queuedPrompt: QueuedPrompt = {
                id: editing?.id ?? nextQueueId.current++,
                request,
                sourceIdentity,
            };
            editingPrompt.current = null;
            composerRef.current?.clear();
            attachments.clear();
            setSelectedConnections([]);
            onIncludeSampleDataChange(false);

            if (isBuilding) {
                setQueuedPrompts((current) => [...current, queuedPrompt]);
                return;
            }


            queuePausedByStop.current = false;
            clarifyingSourceIdentity.current = sourceIdentity;
            clarification.send(request);
        };


        const handleReclaimPrompt = () => {
            const request = clarification.abandon();
            if (request === null) return;
            setSelectedConnections(request.externalConnections);
            onIncludeSampleDataChange(
                request.includeSampleData === true &&
                    clarifyingSourceIdentity.current === sourceIdentity,
            );
            clarifyingSourceIdentity.current = null;
            composerRef.current?.insertContent([
                { type: 'text', text: request.description },
            ]);
            composerRef.current?.focus();
        };

        const handleEdit = (item: QueuedPrompt) => {
            setQueuedPrompts((current) =>
                current.filter((queued) => queued.id !== item.id),
            );
            editingPrompt.current = item;
            modelSelection.setModel(
                item.request.codexModel ?? item.request.claudeModel,
            );
            setSelectedConnections(item.request.externalConnections);
            onIncludeSampleDataChange(
                item.request.includeSampleData === true &&
                    item.sourceIdentity === sourceIdentity,
            );
            composerRef.current?.clear();
            composerRef.current?.insertContent([
                { type: 'text', text: item.request.description },
            ]);
        };

        const handleSendNow = (item: QueuedPrompt) => {
            if (!build.interrupt || interruptPending.current) return;
            interruptPending.current = true;
            setQueuedPrompts((current) =>
                current.filter((queued) => queued.id !== item.id),
            );
            setInterruptNext(item);
            build.interrupt();
        };

        const handleCancelBuild = () => {
            if (!cancelActiveBuild) return;
            if (!interruptNext) {


                queuePausedByStop.current = true;
                setSendingPrompt(null);
            }
            cancelActiveBuild();
        };

        const refreshQueuedRequest = useCallback(
            (item: QueuedPrompt): VizBuildRequest => {
                const { request } = item;
                const sourceMatches = item.sourceIdentity === sourceIdentity;
                const sendSampleData =
                    sourceMatches &&
                    canIncludeSampleData &&
                    request.includeSampleData === true;
                const latestContext = buildContext
                    ? {
                          ...buildContext,
                          elementReferences: request.context?.elementReferences,
                      }
                    : request.context;
                return {
                    ...request,
                    includeSampleData: sendSampleData,
                    context: normalizeVizBuildContext(
                        latestContext,
                        sendSampleData,
                    ),
                };
            },
            [buildContext, canIncludeSampleData, sourceIdentity],
        );



        useEffect(
            function advanceQueueAfterBuildSettles() {
                if (isBuilding || isCancelling || buildError !== null) return;
                if (queuePausedByStop.current) return;
                if (
                    latestReadyVersion !== null &&
                    buildContext &&
                    !buildContext.schema
                )
                    return;

                if (interruptNext) {
                    interruptPending.current = false;
                    setInterruptNext(null);
                    setSendingPrompt(interruptNext);
                    sendBuild(refreshQueuedRequest(interruptNext));
                    return;
                }

                if (latestReadyVersion === lastHandledReadyVersion.current)
                    return;
                lastHandledReadyVersion.current = latestReadyVersion;

                const [next, ...remaining] = queuedPrompts;
                if (!next) {
                    setSendingPrompt(null);
                    return;
                }
                setQueuedPrompts(remaining);
                setSendingPrompt(next);
                sendBuild(refreshQueuedRequest(next));
            },
            [
                buildError,
                buildContext,
                interruptNext,
                isBuilding,
                isCancelling,
                latestReadyVersion,
                queuedPrompts,
                refreshQueuedRequest,
                sendBuild,
            ],
        );

        const handlePaste: ClipboardEventHandler = (event) => {
            if (event.clipboardData.files.length === 0) return;
            event.preventDefault();
            attachments.add(Array.from(event.clipboardData.files));
        };

        const handleDragOver: DragEventHandler = (event) => {
            event.preventDefault();
        };

        const handleDrop: DragEventHandler = (event) => {
            event.preventDefault();
            attachments.add(Array.from(event.dataTransfer.files));
        };

        const handleCaptureScreenshot = async () => {
            if (!onCaptureScreenshot || isCapturingScreenshot) return;
            setIsCapturingScreenshot(true);
            try {
                attachments.add([await onCaptureScreenshot()], {
                    kind: 'screenshot',
                });
            } catch (error) {
                showToastError({
                    title: shuziBiTranslate("lightdash:ui_failed_to_capture_screenshot_de47aa66"),
                    subtitle: getErrorMessage(error),
                });
            } finally {
                setIsCapturingScreenshot(false);
            }
        };

        const visibleSendingPrompt =
            !isBuilding && buildError === null ? sendingPrompt : null;
        const queuedStackSize =
            queuedPrompts.length + (visibleSendingPrompt ? 1 : 0);
        const isClarifying = clarification.clarifyingPrompt !== null;
        const hasNarration = hasVersionNarration(narration);
        const questions = clarification.pending;
        const hasStack = queuedStackSize > 0 || isBuilding || isClarifying;

        const isComposerLocked = isClarifying || questions !== null;
        const themePickerDisabled =
            isBuilding ||
            isComposerLocked ||
            !themesQuery.isSuccess ||
            modelSelection.isLoading ||
            queuedStackSize > 0;

        const handleThemeChange = (designUuid: string | null) => {
            if (themePickerDisabled || designUuid === selectedThemeUuid) return;
            if (isNewChart) {
                setNewThemeUuid(designUuid);
                return;
            }
            build.send({
                description:
                    designUuid === null
                        ? 'Remove theme'
                        : `Apply theme: ${themes.find((theme) => theme.designUuid === designUuid)?.name ?? 'Selected theme'}`,
                designUuid,
                fileIds: [],
                clarifications: [],
                externalConnections: [],
                ...modelSelection.modelRequest,
            });
        };

        return (
            <Box
                className={classes.pillHost}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
            >
                {questions !== null && (
                    <ClarifyingQuestions
                        prompt={questions.prompt}
                        questions={questions.questions}
                        answers={clarification.answers}
                        onAnswer={clarification.answer}
                        onEditPrompt={handleReclaimPrompt}
                        onSkip={() => clarification.build(true)}
                        onBuild={() => clarification.build(false)}
                    />
                )}
                {hasStack && (
                    <Box
                        className={classes.queue}
                        data-building={isBuilding || isClarifying || undefined}
                        data-narration={
                            (isBuilding && hasNarration) || undefined
                        }
                    >
                        {isClarifying && (
                            <Box
                                className={`${classes.stackRow} ${classes.buildingStatus}`}
                            >
                                <Loader size={13} color="ldGray.6" />
                                <Text
                                    className={classes.buildingLabel}
                                    fz="xs"
                                    fw={600}
                                    inherit
                                > <ShuziBiText i18nKey="lightdash:ui_reading_your_prompt_fee4f3a2" /> </Text>
                                <Text
                                    className={classes.buildingPrompt}
                                    fz="xs"
                                    c="dimmed"
                                    lineClamp={1}
                                >
                                    “{clarification.clarifyingPrompt}”
                                </Text>
                                <Anchor
                                    className={classes.cancelBuild}
                                    component="button"
                                    type="button"
                                    size="xs"
                                    c="dimmed"
                                    fw={500}
                                    onClick={handleReclaimPrompt}
                                > <ShuziBiText i18nKey="lightdash:native_filters_actions_cancel" /> </Anchor>
                            </Box>
                        )}
                        {isBuilding && (
                            <Box
                                className={`${classes.stackRow} ${classes.buildingStatus}`}
                                data-has-narration={hasNarration || undefined}
                            >
                                <Loader size={13} color="ldGray.6" />
                                <Text
                                    className={classes.buildingLabel}
                                    fz="xs"
                                    fw={600}
                                    inherit
                                > <ShuziBiText i18nKey="lightdash:ui_building_fce677bf" />{elapsed ? ` ${elapsed}` : ''}
                                </Text>
                                {build.cancelError ? (
                                    <Text
                                        className={classes.buildingPrompt}
                                        fz="xs"
                                        c="red.6"
                                        lineClamp={1}
                                        role="alert"
                                    > <ShuziBiText i18nKey="lightdash:ui_could_not_cancel_7458c9bb" /> {build.cancelError}
                                    </Text>
                                ) : (
                                    buildingPrompt && (
                                        <Text
                                            className={classes.buildingPrompt}
                                            fz="xs"
                                            c="dimmed"
                                            lineClamp={1}
                                        >
                                            “{buildingPrompt}”
                                        </Text>
                                    )
                                )}
                                {queuedPrompts.length > 0 && (
                                    <Text
                                        fz="xs"
                                        c="dimmed"
                                        className={classes.queuedCount}
                                    >
                                        · {queuedPrompts.length} <ShuziBiText i18nKey="lightdash:ui_queued_4c198751" /> </Text>
                                )}
                                {cancelActiveBuild && (
                                    <Anchor
                                        className={classes.cancelBuild}
                                        component="button"
                                        type="button"
                                        size="xs"
                                        c="dimmed"
                                        fw={500}
                                        onClick={handleCancelBuild}
                                        disabled={isCancelling}
                                    >
                                        {isCancelling
                                            ? 'Cancelling…'
                                            : shuziBiTranslate("lightdash:native_filters_actions_cancel")}
                                    </Anchor>
                                )}
                            </Box>
                        )}
                        {isBuilding && hasNarration && (
                            <AppVersionNarration
                                narration={narration}
                                isLive
                                className={classes.liveNarration}
                            />
                        )}
                        {queuedStackSize > 0 && (
                            <Box
                                className={classes.queueList}
                                role="list"
                                aria-label={shuziBiTranslate("lightdash:template_90aa2dfb037e", {v0: String(queuedStackSize), v1: String((queuedStackSize === 1 ? 'prompt' : 'prompts'))})}
                            >
                                {visibleSendingPrompt && (
                                    <QueuedPromptRow
                                        item={visibleSendingPrompt}
                                        state="sending"
                                        canInterrupt={false}
                                        onEdit={() => undefined}
                                        onRemove={() => undefined}
                                        onSendNow={() => undefined}
                                    />
                                )}
                                {queuedPrompts.map((item, index) => (
                                    <QueuedPromptRow
                                        key={item.id}
                                        item={item}
                                        state={
                                            !isBuilding && index === 0
                                                ? 'next'
                                                : 'queued'
                                        }
                                        canInterrupt={
                                            isBuilding &&
                                            build.interrupt !== null &&
                                            interruptNext === null &&
                                            !isCancelling
                                        }
                                        onEdit={() => handleEdit(item)}
                                        onRemove={() =>
                                            setQueuedPrompts((current) =>
                                                current.filter(
                                                    (queued) =>
                                                        queued.id !== item.id,
                                                ),
                                            )
                                        }
                                        onSendNow={() => handleSendNow(item)}
                                    />
                                ))}
                            </Box>
                        )}
                    </Box>
                )}
                <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    hidden
                    onChange={(event) => {
                        attachments.add(Array.from(event.target.files ?? []));
                        event.target.value = '';
                    }}
                />
                <PromptComposer
                    ref={composerRef}
                    variant="card"
                    size="sm"
                    className={classes.composer}
                    placeholder={
                        questions !== null
                            ? 'Answer the questions, or skip, to build…'
                            : isClarifying
                              ? shuziBiTranslate("lightdash:ui_reading_your_prompt_fee4f3a2")
                              : isBuilding
                                ? 'Ask for another change…'
                                : hasVersions
                                  ? 'Ask for a change…'
                                  : 'Describe a new chart type…'
                    }
                    disabled={isComposerLocked}
                    submitDisabled={!canSubmit || isComposerLocked}
                    onEmptyChange={setIsEmpty}
                    onSubmit={handleSubmit}
                    onPaste={handlePaste}
                    toolbarLeft={
                        <Group
                            gap="calc(var(--mantine-spacing-xs) / 2)"
                            wrap="nowrap"
                            miw={0}
                        >
                            <ChartTypeComposerActions
                                panel={composerPanel}
                                onPanelChange={setComposerPanel}
                                disabled={isComposerLocked}
                                onAttach={() => fileInputRef.current?.click()}
                                selectedConnections={selectedConnections}
                                onSelectConnection={(connection) =>
                                    setSelectedConnections((current) => [
                                        ...current,
                                        connection,
                                    ])
                                }
                                onDeselectConnection={deselectConnection}
                                linkedAppUuid={
                                    hasVersions ? composerAppUuid : null
                                }
                            />
                            {elementPicker?.available && (
                                <ElementPickerButton
                                    enabled={elementPicker.enabled}
                                    onToggle={elementPicker.toggle}
                                    disabled={isComposerLocked}
                                />
                            )}
                            {onCaptureScreenshot && (
                                <Tooltip label={shuziBiTranslate("lightdash:ui_attach_screenshot_of_current_render_d1a998e1")}>
                                    <ActionIcon
                                        variant="subtle"
                                        color="gray"
                                        radius="xl"
                                        aria-label={shuziBiTranslate("lightdash:ui_attach_screenshot_25422482")}
                                        onClick={() =>
                                            void handleCaptureScreenshot()
                                        }
                                        disabled={
                                            isComposerLocked ||
                                            isCapturingScreenshot
                                        }
                                        loading={isCapturingScreenshot}
                                    >
                                        <MantineIcon
                                            icon={IconCamera}
                                            size={16}
                                        />
                                    </ActionIcon>
                                </Tooltip>
                            )}
                            {canIncludeSampleData && (
                                <SampleDataButton
                                    enabled={includeSampleData}
                                    onToggle={() =>
                                        onIncludeSampleDataChange(
                                            !includeSampleData,
                                        )
                                    }
                                    disabled={isComposerLocked}
                                />
                            )}
                            <Box
                                className={classes.contextTray}
                                role="group"
                                aria-label={shuziBiTranslate("lightdash:ui_selected_chart_context_3c90aea9")}
                            >
                                <ThemePicker
                                    compact
                                    value={
                                        isNewChart && !themesQuery.isSuccess
                                            ? null
                                            : selectedThemeUuid
                                    }
                                    fallbackLabel={
                                        selectedThemeUuid !== null ||
                                        !themesQuery.isSuccess
                                            ? themeName
                                            : undefined
                                    }
                                    disabled={themePickerDisabled}
                                    opened={composerPanel === 'theme'}
                                    onOpenedChange={(opened) =>
                                        setComposerPanel(
                                            opened ? 'theme' : null,
                                        )
                                    }
                                    onChange={handleThemeChange}
                                    selectionHint={
                                        isNewChart
                                            ? undefined
                                            : 'Selecting a theme rebuilds this chart type.'
                                    }
                                />
                                {themesQuery.isError && (
                                    <Button
                                        size="compact-xs"
                                        variant="subtle"
                                        onClick={() =>
                                            void themesQuery.refetch()
                                        }
                                    > <ShuziBiText i18nKey="lightdash:ui_retry_themes_73c3d66d" /> </Button>
                                )}
                                {savedChartSource && (
                                    <SavedChartSourceChip
                                        source={savedChartSource}
                                        disabled={isComposerLocked}
                                    />
                                )}
                                {linkedConnections.map(({ connection }) => (
                                    <Tooltip
                                        key={connection.externalConnectionUuid}
                                        label={shuziBiTranslate("lightdash:template_28ae41515a57", {v0: String(connection.name)})}
                                    >
                                        <Button
                                            size="compact-xs"
                                            variant="light"
                                            radius="xl"
                                            disabled={isComposerLocked}
                                            onClick={() =>
                                                setComposerPanel('connections')
                                            }
                                            aria-label={shuziBiTranslate("lightdash:template_28ae41515a57", {v0: String(connection.name)})}
                                            leftSection={
                                                <MantineIcon
                                                    icon={IconPlugConnected}
                                                    size={14}
                                                />
                                            }
                                        >
                                            <Text
                                                span
                                                inherit
                                                truncate
                                                className={
                                                    classes.connectionName
                                                }
                                            >
                                                {connection.name}
                                            </Text>
                                        </Button>
                                    </Tooltip>
                                ))}
                                {pendingConnections.map((connection) => (
                                    <Pill
                                        key={connection.externalConnectionUuid}
                                        withRemoveButton
                                        disabled={isComposerLocked}
                                        onRemove={() =>
                                            deselectConnection(
                                                connection.externalConnectionUuid,
                                            )
                                        }
                                        removeButtonProps={{
                                            'aria-label': shuziBiTranslate("lightdash:template_977cb39e19ef", {v0: String(connection.name)}),
                                            'aria-hidden': false,
                                            tabIndex: 0,
                                        }}
                                    >
                                        <Group gap={4} wrap="nowrap">
                                            <MantineIcon
                                                icon={IconPlugConnected}
                                                size={12}
                                            />
                                            <Text
                                                span
                                                inherit
                                                truncate
                                                className={
                                                    classes.connectionName
                                                }
                                            >
                                                {connection.name}
                                            </Text>
                                        </Group>
                                    </Pill>
                                ))}
                            </Box>
                        </Group>
                    }
                    attachments={
                        attachments.attachments.length > 0 ||
                        !!elementPicker?.refs.length ||
                        questions !== null ? (
                            <Stack gap="xs" pb="xs">
                                {!!elementPicker?.refs.length && (
                                    <Group gap={4}>
                                        {elementPicker.refs.map(
                                            (elementRef) => (
                                                <ElementRefPill
                                                    key={elementRefKey(
                                                        elementRef,
                                                    )}
                                                    elementRef={elementRef}
                                                    onRemove={
                                                        isComposerLocked
                                                            ? undefined
                                                            : () =>
                                                                  elementPicker.remove(
                                                                      elementRef,
                                                                  )
                                                    }
                                                />
                                            ),
                                        )}
                                    </Group>
                                )}
                                {attachments.attachments.length > 0 && (
                                    <SelectedAttachmentSection
                                        attachments={attachments.attachments.map(
                                            (attachment) => ({
                                                id: attachment.key,
                                                previewUrl:
                                                    attachment.previewUrl,
                                                filename: attachment.filename,
                                            }),
                                        )}
                                        onRemove={attachments.remove}
                                        disabled={isComposerLocked}
                                    />
                                )}
                                {questions !== null ? (
                                    <Text size="xs" c="dimmed"> <ShuziBiText i18nKey="lightdash:ui_answer_or_skip_first_33c0fde3" /> </Text>
                                ) : null}
                            </Stack>
                        ) : undefined
                    }
                    toolbarRight={
                        <Group
                            gap="calc(var(--mantine-spacing-xs) / 2)"
                            align="center"
                            wrap="nowrap"
                        >
                            <ModelPicker
                                value={modelSelection.selectedModel}
                                onChange={modelSelection.setModel}
                                disabled={
                                    modelSelection.isLoading || isComposerLocked
                                }
                                visibleModels={modelSelection.visibleModels}
                                codingAgent={modelSelection.codingAgent}
                            />
                            {isBuilding && isEmpty ? (
                                <ComposerSubmitButton
                                    icon={IconPlayerStop}
                                    label={
                                        isCancelling
                                            ? 'Cancelling generation'
                                            : 'Stop generation'
                                    }
                                    size="sm"
                                    destructive
                                    disabled={
                                        isCancelling || !cancelActiveBuild
                                    }
                                    loading={isCancelling}
                                    onClick={handleCancelBuild}
                                />
                            ) : (
                                <ComposerSubmitButton
                                    icon={IconArrowUp}
                                    label={
                                        isBuilding ? 'Queue message' : 'Send'
                                    }
                                    size="sm"
                                    disabled={
                                        isEmpty ||
                                        !canSubmit ||
                                        isComposerLocked
                                    }
                                    onClick={handleSubmit}
                                />
                            )}
                        </Group>
                    }
                />
            </Box>
        );
    },
);


const BuilderPromptBar = forwardRef<BuilderPromptBarHandle, Props>(
    function BuilderPromptBar(props, ref) {
        return (
            <Box className={classes.wrap}>
                {props.build.error !== null && (
                    <Box className={classes.failedPill}>
                        <Text fz="sm" c="red.7" lineClamp={1}>
                            {props.build.error}
                        </Text>
                        {props.build.retry && (
                            <Anchor
                                component="button"
                                type="button"
                                size="xs"
                                onClick={props.build.retry}
                            > <ShuziBiText i18nKey="lightdash:ui_retry_ef217ee7" /> </Anchor>
                        )}
                    </Box>
                )}


                <PromptPill key={props.sessionKey} ref={ref} {...props} />
            </Box>
        );
    },
);

export default BuilderPromptBar;
