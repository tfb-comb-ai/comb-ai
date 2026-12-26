// @ts-nocheck
import { QueryClientProvider } from '@tanstack/react-query-v4';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useState, type FC, type PropsWithChildren } from 'react';
import { createQueryClient } from './createQueryClient';

const ReactQueryProvider: FC<PropsWithChildren> = ({ children }) => {
    const [queryClient] = useState(() => createQueryClient());

    return (
        <QueryClientProvider client={queryClient}>
            {children}
            {(process.env.NODE_ENV !== "production") && false && (
                <ReactQueryDevtools initialIsOpen={false} />
            )}
        </QueryClientProvider>
    );
};

export default ReactQueryProvider;
