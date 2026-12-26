// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText, biTranslate as shuziBiTranslate, useBiLocale as shuziBiUseLocale } from "@/lightdash/adapter/i18n";
import {
    Button,
    CopyButton,
    Group,
    ScrollArea,
    Stack,
    Tooltip,
    type ModalProps,
} from '@mantine/core';
import { IconCheck, IconCode, IconCopy } from '@tabler/icons-react';
import ReactJson from 'react-json-view';
import { useRjvTheme } from '../hooks/useRjvTheme';
import MantineIcon from './common/MantineIcon';
import MantineModal from './common/MantineModal';

type Props = Pick<ModalProps, 'opened' | 'onClose'> & {
    heading: string;
    jsonObject: Record<string, unknown>;
};

export const JsonViewerModal = ({
    heading,
    jsonObject,
    opened,
    onClose,
}: Props) => {
const shuziBiLocale = shuziBiUseLocale();

    const theme = useRjvTheme();
    return (
        <MantineModal
            opened={opened}
            onClose={onClose}
            title={heading}
            icon={IconCode}
            cancelLabel={false}
        >
            <Stack>
                <ScrollArea.Autosize mah={500}>
                    <ReactJson
                        theme={theme}
                        enableClipboard={false}
                        src={jsonObject}
                    />
                </ScrollArea.Autosize>

                <Group justify="end">
                    <CopyButton
                        value={JSON.stringify(jsonObject)}
                        timeout={2000}
                    >
                        {({ copied, copy }) => (
                            <Tooltip
                                label={copied ? 'Copied' : shuziBiTranslate("lightdash:ui_copy_ed8814bc")}
                                position="right"
                            >
                                <Button
                                    color={copied ? 'teal' : 'gray'}
                                    onClick={copy}
                                    leftSection={
                                        <MantineIcon
                                            icon={copied ? IconCheck : IconCopy}
                                        />
                                    }
                                > <ShuziBiText i18nKey="lightdash:ui_copy_ed8814bc" /> </Button>
                            </Tooltip>
                        )}
                    </CopyButton>
                </Group>
            </Stack>
        </MantineModal>
    );
};
