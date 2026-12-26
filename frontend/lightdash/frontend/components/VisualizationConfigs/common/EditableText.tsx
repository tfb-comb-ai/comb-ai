// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import {
    ActionIcon,
    Box,
    Group,
    Menu,
    TextInput,
    type TextInputProps,
} from '@mantine/core';
import { IconPencil, IconVariable } from '@tabler/icons-react';
import { clsx } from 'clsx';
import { useRef, type FC } from 'react';
import MantineIcon from '../../common/MantineIcon';
import styles from './EditableText.module.css';

type Props = TextInputProps & {
    lighter?: boolean;

    heading?: boolean;


    granularityFields?: string[];
};

export const EditableText: FC<Props> = ({
    lighter,
    heading,
    granularityFields,
    ...props
}) => {
    const inputRef = useRef<HTMLInputElement>(null);

    const handleIconClick = () => {
        inputRef.current?.focus();
    };

    const hasGranularity = !!granularityFields && granularityFields.length > 0;

    const insertGranularityToken = (field: string) => {
        const input = inputRef.current;
        if (!input) return;
        const token = `\${${field}.granularity}`;
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? input.value.length;
        const nextValue = `${input.value.slice(0, start)}${token}${input.value.slice(end)}`;


        const valueSetter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            'value',
        )?.set;
        valueSetter?.call(input, nextValue);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const caret = start + token.length;
        input.focus();
        input.setSelectionRange(caret, caret);
    };

    const pencil = (
        <MantineIcon
            className={styles.action}
            color="dimmed"
            icon={IconPencil}
            onClick={handleIconClick}
        />
    );

    return (
        <Box className={styles.root}>
            <TextInput
                size="xs"
                {...props}
                ref={inputRef}
                classNames={{
                    input: clsx(
                        styles.input,
                        lighter && styles.lighter,
                        heading && styles.heading,
                    ),
                }}
                rightSectionWidth={hasGranularity ? 48 : undefined}
                rightSection={
                    hasGranularity ? (
                        <Group gap={2} wrap="nowrap">
                            <Menu position="bottom-end">
                                <Menu.Target>
                                    <ActionIcon
                                        className={styles.action}
                                        size="xs"
                                    >
                                        <MantineIcon icon={IconVariable} />
                                    </ActionIcon>
                                </Menu.Target>
                                <Menu.Dropdown>
                                    <Menu.Label> <ShuziBiText i18nKey="lightdash:ui_insert_date_granularity_b8b8f447" /> </Menu.Label>
                                    {granularityFields.map((field) => (
                                        <Menu.Item
                                            key={field}
                                            onClick={() =>
                                                insertGranularityToken(field)
                                            }
                                        >
                                            {`\${${field}.granularity}`}
                                        </Menu.Item>
                                    ))}
                                </Menu.Dropdown>
                            </Menu>
                            {pencil}
                        </Group>
                    ) : (
                        pencil
                    )
                }
            />
        </Box>
    );
};
