// @ts-nocheck
import {
    createPolymorphicComponent,
    Paper,
    type PaperProps,
} from '@mantine/core';
import { clsx } from 'clsx';
import { forwardRef, type Ref } from 'react';
import classes from './PolymorphicPaperButton.module.css';





export const PolymorphicPaperButton = createPolymorphicComponent<
    'button',
    PaperProps
>(
    forwardRef<HTMLDivElement, PaperProps>(
        ({ className, ...props }: PaperProps, ref: Ref<HTMLDivElement>) => (
            <Paper
                ref={ref}
                {...props}
                className={clsx(classes.root, className)}
            />
        ),
    ),
);
