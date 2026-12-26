// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { Button, Group, Paper, Text, type PaperProps } from '@mantine/core';
import { type FC } from 'react';

type InlineErrorStateProps = PaperProps & {
    message: string;
    onRetry?: () => void;
};



const InlineErrorState: FC<InlineErrorStateProps> = ({
    message,
    onRetry,
    ...paperProps
}) => (
    <Paper variant="dotted" p="md" {...paperProps}>
        <Group justify="space-between" gap="xs">
            <Text fz="sm" c="dimmed">
                {message}
            </Text>
            {onRetry && (
                <Button variant="subtle" size="compact-xs" onClick={onRetry}> <ShuziBiText i18nKey="lightdash:ui_retry_ef217ee7" /> </Button>
            )}
        </Group>
    </Paper>
);

export default InlineErrorState;
