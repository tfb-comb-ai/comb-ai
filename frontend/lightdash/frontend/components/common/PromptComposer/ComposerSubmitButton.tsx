// @ts-nocheck
import { ActionIcon } from '@mantine/core';
import { type Icon } from '@tabler/icons-react';
import MantineIcon from '../MantineIcon';
import classes from './ComposerSubmitButton.module.css';

type Props = {
    icon: Icon;
    label: string;
    onClick: () => void;
    size?: 'sm' | 'lg';
    disabled?: boolean;
    loading?: boolean;

    destructive?: boolean;

    accent?: 'none' | 'indigo';
    className?: string;

    [tourAttribute: `data-tour-${string}`]: string | undefined;
};

export const ComposerSubmitButton = ({
    icon,
    label,
    onClick,
    size = 'lg',
    disabled = false,
    loading = false,
    destructive = false,
    accent = 'none',
    className,
    ...tourAttributes
}: Props) => (
    <ActionIcon
        {...tourAttributes}
        variant="filled"
        size={size === 'lg' ? 'lg' : 'md'}
        className={`${classes.submitButton} ${className ?? ''}`}
        data-composer-size={size}
        data-destructive={destructive}
        data-accent={accent}
        disabled={disabled}
        loading={loading}
        onClick={onClick}
        aria-label={label}
    >
        <MantineIcon
            icon={icon}
            color="ldGray.0"
            size={size === 'lg' ? 20 : 18}
            stroke={2}
        />
    </ActionIcon>
);
