// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    Box,
    Button,
    Flex,
    Group,
    Modal,
    Paper,
    Stack,
    Text,
    useMatches,
    type FlexProps,
    type ModalBodyProps,
    type ModalContentProps,
    type ModalHeaderProps,
    type ModalRootProps,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
    IconAlertCircle,
    IconTrash,
    type Icon as IconType,
} from '@tabler/icons-react';
import clsx from 'clsx';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import MantineIcon from '../MantineIcon';
import classes from './MantineModal.module.css';
import { MantineModalContext } from './useMantineModalClose';






export type MantineModalVariant = 'default' | 'delete';








export type MantineModalRole = 'dialog' | 'alertdialog';

const VARIANT_CONFIG: Record<
    MantineModalVariant,
    { icon?: IconType; color?: string; confirmLabel: string }
> = {
    default: {
        confirmLabel: 'Confirm',
    },
    delete: {
        icon: IconTrash,
        color: 'red',
        get confirmLabel() { return shuziBiTranslate("lightdash:ui_delete_3dbe79b1"); },
    },
};




const getVariantDescription = (
    variant: MantineModalVariant,
    resourceType?: string,
    resourceLabel?: string,
): string | undefined => {
    if (variant === 'delete' && resourceType) {
        if (resourceLabel) {
            return `Are you sure you want to delete the ${resourceType} "${resourceLabel}"?`;
        }
        return `Are you sure you want to delete this ${resourceType}?`;
    }
    return undefined;
};

export type MantineModalProps = {
    opened: boolean;
    onClose: () => void;
    title: React.ReactNode;





    variant?: MantineModalVariant;










    role?: MantineModalRole;




    resourceType?: string;





    resourceLabel?: string;





    subtitle?: React.ReactNode;
    icon?: IconType;




    size?: ModalRootProps['size'];






    fullScreen?: boolean;




    withCloseButton?: boolean;






    description?: string;



    children?: React.ReactNode;




    onConfirm?: () => void;




    confirmLabel?: string;




    confirmDisabled?: boolean;




    confirmLoading?: boolean;




    actions?: React.ReactNode;




    leftActions?: React.ReactNode;




    headerActions?: React.ReactNode;





    footer?: React.ReactNode;




    cancelLabel?: string | false;





    cancelDisabled?: boolean;




    onCancel?: () => void;





    confirmBeforeClose?: boolean;
    modalRootProps?: Partial<ModalRootProps>;
    modalContentProps?: Partial<ModalContentProps>;
    modalHeaderProps?: Partial<ModalHeaderProps>;
    modalBodyProps?: Partial<ModalBodyProps>;
    modalActionsProps?: Partial<FlexProps>;






    bodyScrollAreaMaxHeight?: string;
};

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';


const handledEscapeEvents = new WeakSet<KeyboardEvent>();





const useTopmostDialogEscape = (
    ref: React.RefObject<HTMLDivElement | null>,
    enabled: boolean,
    onEscape: () => void,
) => {
const shuziBiLocale = shuziBiUseLocale();

    useEffect(() => {
        if (!enabled) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (
                event.key !== 'Escape' ||
                event.isComposing ||
                event.defaultPrevented
            )
                return;
            if (handledEscapeEvents.has(event)) return;
            const target = event.target as HTMLElement | null;
            if (
                target?.getAttribute?.('data-mantine-stop-propagation') ===
                'true'
            )
                return;

            const ownDialog = ref.current?.matches(DIALOG_SELECTOR)
                ? ref.current
                : ref.current?.querySelector(DIALOG_SELECTOR);
            if (!ownDialog) return;

            const active = document.activeElement;
            if (
                active &&
                active !== document.body &&
                !ownDialog.contains(active)
            ) {
                return;
            }
            const dialogs = document.querySelectorAll(DIALOG_SELECTOR);
            if (dialogs[dialogs.length - 1] !== ownDialog) return;
            handledEscapeEvents.add(event);
            onEscape();
        };


        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [ref, enabled, onEscape]);
};

const MantineModal: React.FC<MantineModalProps> = ({
    opened,
    onClose,
    title,
    subtitle,
    variant = 'default',
    role = variant === 'delete' ? 'alertdialog' : 'dialog',
    resourceType,
    resourceLabel,
    icon,
    size = 'lg',
    fullScreen = false,
    withCloseButton = true,
    description,
    children,
    onConfirm,
    confirmLabel,
    confirmDisabled = false,
    confirmLoading = false,
    actions,
    leftActions,
    headerActions,
    footer,
    cancelLabel = shuziBiTranslate("lightdash:native_filters_actions_cancel"),
    cancelDisabled = false,
    onCancel,
    confirmBeforeClose = false,
    modalRootProps,
    modalContentProps,
    modalHeaderProps,
    modalBodyProps,
    modalActionsProps,
    bodyScrollAreaMaxHeight = 'calc(80vh - 140px)',
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const compact = useMatches(
        { base: true, sm: false },
        { getInitialValueInEffect: false },
    );
    const [
        isConfirmCloseOpen,
        { open: openConfirmClose, close: closeConfirmClose },
    ] = useDisclosure(false);

    useEffect(() => {
        if (!opened) {
            closeConfirmClose();
        }
    }, [opened, closeConfirmClose]);

    const handleClose = useCallback(() => {
        if (confirmBeforeClose) {
            openConfirmClose();
        } else {
            onClose();
        }
    }, [confirmBeforeClose, onClose, openConfirmClose, shuziBiLocale]);



    const closeContext = useMemo(
        () => ({ requestClose: handleClose }),
        [handleClose, shuziBiLocale],
    );

    const config = VARIANT_CONFIG[variant];

    const isAlertDialog = role === 'alertdialog';
    const mobileFullScreen = compact && !isAlertDialog;






    const { closeOnEscape = !isAlertDialog, ...rootProps } =
        modalRootProps ?? {};
    const contentRef = useRef<HTMLDivElement>(null);
    useTopmostDialogEscape(contentRef, opened && closeOnEscape, handleClose);
    const confirmContentRef = useRef<HTMLDivElement>(null);
    useTopmostDialogEscape(
        confirmContentRef,
        isConfirmCloseOpen,
        closeConfirmClose,
    );

    const effectiveIcon = icon ?? config.icon;

    const effectiveDescription =
        description ??
        getVariantDescription(variant, resourceType, resourceLabel);

    const effectiveConfirmLabel = confirmLabel ?? config.confirmLabel;

    const confirmButtonColor = config.color;

    return (
        <MantineModalContext.Provider value={closeContext}>
            <Modal.Root
                opened={opened}
                onClose={handleClose}
                size={fullScreen ? 'auto' : size}
                centered
                closeOnClickOutside={isAlertDialog ? false : undefined}
                {...rootProps}
                closeOnEscape={false}
                fullScreen={mobileFullScreen || rootProps.fullScreen}
                yOffset={
                    mobileFullScreen
                        ? 0
                        : (rootProps.yOffset ?? (fullScreen ? 24 : undefined))
                }
                xOffset={
                    mobileFullScreen
                        ? 0
                        : (rootProps.xOffset ?? (fullScreen ? 24 : undefined))
                }
            >
                <Modal.Overlay />
                <Modal.Content
                    {...modalContentProps}
                    ref={contentRef}
                    role={isAlertDialog ? 'alertdialog' : undefined}
                    className={clsx(
                        !fullScreen && !mobileFullScreen && classes.content,
                        modalContentProps?.className,
                        mobileFullScreen
                            ? classes.mobileContent
                            : fullScreen && classes.fullScreenContent,
                    )}
                >
                    <Modal.Header
                        className={classes.header}
                        px={{ base: 'md', sm: 'xl' }}
                        py="md"
                        {...modalHeaderProps}
                    >
                        <Group
                            className={classes.titleGroup}
                            gap="sm"
                            flex={1}


                            miw={0}
                            wrap="nowrap"
                            align={subtitle ? 'center' : 'flex-start'}
                        >
                            {effectiveIcon ? (
                                <Paper p="6px" radius="md">
                                    <MantineIcon
                                        icon={effectiveIcon}
                                        size="md"
                                    />
                                </Paper>
                            ) : null}
                            <Stack gap={2} miw={0}>
                                <Modal.Title
                                    c="ldDark.9"
                                    fw={600}
                                    fz="md"
                                    lh="28px"
                                >
                                    {title}
                                </Modal.Title>
                                {subtitle ? (
                                    <Text c="dimmed" fz="sm" lh="20px">
                                        {subtitle}
                                    </Text>
                                ) : null}
                            </Stack>
                        </Group>
                        {headerActions ? (
                            <Group
                                className={classes.headerActions}
                                gap="sm"
                                mr={{ base: 0, sm: 'md' }}
                            >
                                {headerActions}
                            </Group>
                        ) : null}
                        {withCloseButton && (
                            <Modal.CloseButton
                                className={classes.closeButton}
                                aria-label={shuziBiTranslate("lightdash:ui_close_d2c0aec0")}

                                data-tour-anchor="modal-close"
                                data-tour-hint="Close the dialog"
                            />
                        )}
                    </Modal.Header>

                    <Modal.Body
                        p={0}
                        className={classes.body}
                        mah={
                            fullScreen || mobileFullScreen
                                ? undefined
                                : bodyScrollAreaMaxHeight
                        }
                    >
                        <Stack
                            gap="md"
                            h={fullScreen ? '100%' : undefined}
                            px={modalBodyProps?.px ?? { base: 'md', sm: 'xl' }}
                            py={modalBodyProps?.py ?? 'md'}
                            bg={modalBodyProps?.bg}
                            mah={modalBodyProps?.mah}
                            mih={modalBodyProps?.mih}
                        >
                            {effectiveDescription && (
                                <Text fz="sm">{effectiveDescription}</Text>
                            )}
                            {children}
                        </Stack>
                    </Modal.Body>

                    {footer && !fullScreen ? (
                        <Box className={classes.actions} px="xl" py="md">
                            {footer}
                        </Box>
                    ) : (onConfirm || actions || leftActions) && !fullScreen ? (
                        <Flex
                            className={classes.actions}
                            px="xl"
                            py="md"
                            justify={leftActions ? 'space-between' : 'flex-end'}
                            align="center"
                            {...modalActionsProps}
                        >
                            {leftActions ?? <div />}
                            <Group gap="sm">
                                {cancelLabel !== false && (
                                    <Button
                                        variant="default"
                                        onClick={onCancel ?? handleClose}
                                        disabled={cancelDisabled}
                                    >
                                        {cancelLabel}
                                    </Button>
                                )}
                                {actions}
                                {onConfirm && (
                                    <Button
                                        color={confirmButtonColor}
                                        onClick={onConfirm}
                                        disabled={confirmDisabled}
                                        loading={confirmLoading}

                                        data-tour-anchor="modal-confirm"
                                        data-tour-hint="Confirm the change"
                                    >
                                        {effectiveConfirmLabel}
                                    </Button>
                                )}
                            </Group>
                        </Flex>
                    ) : null}
                </Modal.Content>
            </Modal.Root>

            {confirmBeforeClose && (
                <Modal.Root
                    opened={isConfirmCloseOpen}
                    closeOnEscape={false}
                    onClose={closeConfirmClose}
                    size="sm"
                    centered
                >
                    <Modal.Overlay />
                    <Modal.Content role="alertdialog" ref={confirmContentRef}>
                        <Modal.Header
                            className={classes.header}
                            px="xl"
                            py="md"
                        >
                            <Group gap="sm" flex={1} miw={0} wrap="nowrap">
                                <Paper p="6px" radius="md">
                                    <MantineIcon
                                        icon={IconAlertCircle}
                                        size="md"
                                    />
                                </Paper>
                                <Modal.Title
                                    c="ldDark.9"
                                    fw={600}
                                    fz="md"
                                    lh="28px"
                                > <ShuziBiText i18nKey="lightdash:ui_unsaved_changes_fdae31e3" /> </Modal.Title>
                            </Group>
                            <Modal.CloseButton aria-label={shuziBiTranslate("lightdash:ui_close_d2c0aec0")} />
                        </Modal.Header>
                        <Modal.Body p={0}>
                            <Stack gap="md" px="xl" py="md">
                                <Text fz="sm"> <ShuziBiText i18nKey="lightdash:ui_you_have_unsaved_changes_are_you_sure_you_want_to_close_c445c55b" /> </Text>
                            </Stack>
                        </Modal.Body>
                        <Flex
                            className={classes.actions}
                            px="xl"
                            py="md"
                            justify="flex-end"
                            align="center"
                        >
                            <Group gap="sm">
                                <Button
                                    variant="default"
                                    onClick={closeConfirmClose}
                                > <ShuziBiText i18nKey="lightdash:ui_keep_editing_7086cfd8" /> </Button>
                                <Button
                                    color="red"
                                    onClick={() => {
                                        closeConfirmClose();
                                        onClose();
                                    }}
                                > <ShuziBiText i18nKey="lightdash:ui_discard_changes_cb7e0ac2" /> </Button>
                            </Group>
                        </Flex>
                    </Modal.Content>
                </Modal.Root>
            )}
        </MantineModalContext.Provider>
    );
};

export default MantineModal;
