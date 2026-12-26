// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    assertUnreachable,
    DashboardTileTypes,
    defaultTileSize,
    type Dashboard,
    type DashboardDataAppTileProperties,
    type DashboardHeadingTileProperties,
    type DashboardLoomTileProperties,
    type DashboardMarkdownTile,
    type DashboardMarkdownTileProperties,
} from '@lightdash/common';
import { Button, Stack, Text } from '@mantine/core';
import { useForm, type UseFormReturnType } from '@mantine/form';
import {
    IconAppWindow,
    IconHeading,
    IconMarkdown,
    IconVideo,
} from '@tabler/icons-react';
import { useMemo, useState, type FC } from 'react';
import { v4 as uuid4 } from 'uuid';
import MantineModal from '../../common/MantineModal';
import DataAppTileForm from './DataAppTileForm';
import HeadingTileForm from './HeadingTileForm';
import LoomTileForm from './LoomTileForm';
import MarkdownTileForm from './MarkdownTileForm';
import { getLoomId, markdownTileContentTransform } from './utils';

type Tile = Dashboard['tiles'][number];
type TileProperties = Tile['properties'];

type AddProps = {
    opened: boolean;
    onClose: () => void;
    type:
        | DashboardTileTypes.LOOM
        | DashboardTileTypes.MARKDOWN
        | DashboardTileTypes.HEADING
        | DashboardTileTypes.DATA_APP;
    onConfirm: (tile: Tile) => void;
};

export const TileAddModal: FC<AddProps> = ({
    opened,
    type,
    onClose,
    onConfirm,
}) => {
const shuziBiLocale = shuziBiUseLocale();

    const [errorMessage, setErrorMessage] = useState<string>();

    const getValidators = () => {
        const urlValidator = {
            url: (value: string | undefined) =>
                getLoomId(value) ? null : 'Loom url not valid',
        };
        const titleValidator = {
            title: (value: string | undefined) =>
                !value || !value.length ? 'Required field' : null,
        };
        const textValidator = {
            text: (value: string | undefined) =>
                !value || !value.length ? 'Required field' : null,
        };
        const appUuidValidator = {
            appUuid: (value: string | undefined) =>
                !value || !value.length ? 'Required field' : null,
        };
        if (type === DashboardTileTypes.LOOM)
            return { ...urlValidator, ...titleValidator };
        if (type === DashboardTileTypes.HEADING) return textValidator;
        if (type === DashboardTileTypes.DATA_APP)
            return { ...titleValidator, ...appUuidValidator };
    };

    const form = useForm<TileProperties>({
        validate: getValidators(),
        validateInputOnChange: ['title', 'url', 'content', 'text'],
        transformValues(values) {
            if (type === DashboardTileTypes.MARKDOWN) {
                return markdownTileContentTransform(
                    values as DashboardMarkdownTile['properties'],
                );
            }

            return values;
        },
    });

    const tileIcon = useMemo(() => {
        switch (type) {
            case DashboardTileTypes.MARKDOWN:
                return IconMarkdown;
            case DashboardTileTypes.LOOM:
                return IconVideo;
            case DashboardTileTypes.HEADING:
                return IconHeading;
            case DashboardTileTypes.DATA_APP:
                return IconAppWindow;
            default:
                return assertUnreachable(type, 'Tile type not supported');
        }
    }, [type]);

    const tileTitle = useMemo(() => {
        switch (type) {
            case DashboardTileTypes.MARKDOWN:
                return shuziBiTranslate("lightdash:tile_title_0");
            case DashboardTileTypes.LOOM:
                return shuziBiTranslate("lightdash:tile_title_1");
            case DashboardTileTypes.HEADING:
                return shuziBiTranslate("lightdash:tile_title_2");
            case DashboardTileTypes.DATA_APP:
                return shuziBiTranslate("lightdash:tile_title_3");
            default:
                return assertUnreachable(type, 'Tile type not supported');
        }
    }, [type, shuziBiLocale]);

    if (!type) return null;

    const handleConfirm = form.onSubmit(({ ...properties }) => {
        if (type === DashboardTileTypes.MARKDOWN) {
            const markdownForm = properties as any;
            if (!markdownForm.title && !markdownForm.content) {
                setErrorMessage(shuziBiTranslate("lightdash:ui_required_tile_content"));
                return;
            }
        }

        let size = defaultTileSize;

        if (type === DashboardTileTypes.HEADING) {
            size = {
                ...defaultTileSize,
                h: 1,
                w: 36,
            };
        }
        onConfirm({
            uuid: uuid4(),
            properties: properties as any,
            type,
            tabUuid: undefined,
            ...size,
        });

        form.reset();
        setErrorMessage('');
    });

    const handleClose = () => {
        form.reset();
        setErrorMessage('');
        onClose?.();
    };

    return (
        <MantineModal
            opened={opened}
            onClose={handleClose}
            title={tileTitle}
            icon={tileIcon}
            size="xl"
            actions={
                <Button
                    type="submit"
                    form="add-tile-form"
                    disabled={!form.isValid()}
                > <ShuziBiText i18nKey="lightdash:ui_add_c5573507" /> </Button>
            }
        >
            <form
                id="add-tile-form"
                onSubmit={handleConfirm}
                data-testid="add-tile-form"
            >
                <Stack gap="lg">
                    {type === DashboardTileTypes.MARKDOWN ? (
                        <MarkdownTileForm
                            form={
                                form as UseFormReturnType<
                                    DashboardMarkdownTileProperties['properties']
                                >
                            }
                        />
                    ) : type === DashboardTileTypes.LOOM ? (
                        <LoomTileForm
                            form={
                                form as UseFormReturnType<
                                    DashboardLoomTileProperties['properties']
                                >
                            }
                            withHideTitle={false}
                        />
                    ) : type === DashboardTileTypes.HEADING ? (
                        <HeadingTileForm
                            form={
                                form as UseFormReturnType<
                                    DashboardHeadingTileProperties['properties']
                                >
                            }
                        />
                    ) : type === DashboardTileTypes.DATA_APP ? (
                        <DataAppTileForm
                            form={
                                form as UseFormReturnType<
                                    DashboardDataAppTileProperties['properties']
                                >
                            }
                        />
                    ) : (
                        assertUnreachable(type, 'Tile type not supported')
                    )}

                    {errorMessage && (
                        <Text c="red" fz="sm">
                            {errorMessage}
                        </Text>
                    )}
                </Stack>
            </form>
        </MantineModal>
    );
};
