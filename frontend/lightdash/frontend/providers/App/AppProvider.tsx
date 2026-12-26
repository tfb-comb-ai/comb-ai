// @ts-nocheck
import { useQueryClient } from '@tanstack/react-query-v4';
import { useEffect, useRef, type FC } from 'react';
import useHealth from '../../hooks/health/useHealth';
import { LAST_PROJECT_KEY, LAST_USER_KEY } from '../../hooks/useActiveProject';
import useUser from '../../hooks/user/useUser';
import AppProviderContext from './context';

const AppProvider: FC<React.PropsWithChildren<{}>> = ({ children }) => {
    const health = useHealth();
    const user = useUser(!!health?.data?.isAuthenticated);
    const queryClient = useQueryClient();











    const sessionIdentityRef = useRef<string | null | undefined>(undefined);
    useEffect(() => {

        let currentIdentity: string | null | undefined;
        if (health.data) {
            currentIdentity = health.data.isAuthenticated
                ? user.data?.userUuid
                : null;
        }
        if (currentIdentity === undefined) return;

        const previousSessionIdentity = sessionIdentityRef.current;
        sessionIdentityRef.current = currentIdentity;

        if (
            previousSessionIdentity != null &&
            previousSessionIdentity !== currentIdentity
        ) {





            queryClient.clear();
        }

        if (currentIdentity !== null) {
            const storedIdentity = localStorage.getItem(LAST_USER_KEY);
            if (storedIdentity !== null && storedIdentity !== currentIdentity) {
                localStorage.removeItem(LAST_PROJECT_KEY);
                void queryClient.invalidateQueries(['activeProject']);
            }
            localStorage.setItem(LAST_USER_KEY, currentIdentity);
        }
    }, [health.data, user.data?.userUuid, queryClient]);

    const value = {
        health,
        user,
    };

    return (
        <AppProviderContext.Provider value={value}>
            {children}
        </AppProviderContext.Provider>
    );
};

export default AppProvider;
