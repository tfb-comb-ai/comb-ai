// @ts-nocheck
import { Group, Paper } from '@mantine/core';
import { type FC, type ReactNode } from 'react';




export const FloatingActionsPill: FC<{
    className?: string;
    children: ReactNode;
    visible?: boolean;
    compact?: boolean;
}> = ({ className, children, visible = true, compact = false }) => (
    <Paper
        p={compact ? 2 : 5}
        shadow="sm"
        pos="absolute"
        top={-6}
        right={-2}
        className={className}
        data-visible={visible}
    >
        <Group gap={compact ? 2 : 5} wrap="nowrap">
            {children}
        </Group>
    </Paper>
);
