// @ts-nocheck
import { type StackProps } from '@mantine/core';
import { type FC } from 'react';
import SuboptimalState from './SuboptimalState/SuboptimalState';

type EmptyStateLoaderProps = StackProps & {
    title?: string;
    description?: string;
    'data-testid'?: string;
};





const EmptyStateLoader: FC<EmptyStateLoaderProps> = ({
    title,
    description,
    ...rest
}) => (
    <SuboptimalState
        title={title}
        description={description}
        loading
        {...rest}
    />
);

export default EmptyStateLoader;
