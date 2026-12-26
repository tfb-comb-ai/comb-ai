// @ts-nocheck
// SHUZI-I18N:
import { BiText as ShuziBiText } from "@/lightdash/adapter/i18n";
import { type InlineError } from '@lightdash/common';
import { Box, Stack, Text } from '@mantine/core';
import type { FC } from 'react';
import styles from './WarningsHoverCardContent.module.css';

type WarningsHoverCardContentProps = {
    type: 'warnings' | 'errors';
    warnings: InlineError[];
};





const WarningsHoverCardContent: FC<WarningsHoverCardContentProps> = ({
    type,
    warnings,
}) => (
    <>
        <Text fz="sm" fw={600} mb="xs"> <ShuziBiText i18nKey="lightdash:ui_compilation_2bc30225" /> {type} ({warnings.length})
        </Text>
        <Stack className={styles.warningsList} gap="xs" mah={250}>
            {warnings.map((warning, idx) => (
                <Box
                    className={styles.warningBox}
                    key={idx}
                    p="xs"
                    bg="ldGray.0"
                >
                    <Text className={styles.warningText} fz="xs">
                        {warning.message}
                    </Text>
                </Box>
            ))}
        </Stack>
    </>
);

export default WarningsHoverCardContent;
