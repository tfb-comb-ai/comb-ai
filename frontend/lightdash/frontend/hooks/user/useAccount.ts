// @ts-nocheck
import {
    parseAccount,
    type Account,
    type AccountWithoutHelpers,
    type ApiError,
} from '@lightdash/common';
import { useQuery } from '@tanstack/react-query-v4';
import { lightdashApi } from '../../api';





const getAccount = async <T extends Account>(): Promise<T> => {
    const accountData = await lightdashApi<Account>({
        url: `/user/account`,
        method: 'GET',
    });

    return parseAccount(accountData as AccountWithoutHelpers<Account>) as T;
};

export const useAccount = <T extends Account>(
    isAuthenticated: boolean = true,
) => {
    return useQuery<T, ApiError>({
        queryKey: ['account'],
        queryFn: getAccount,
        enabled: isAuthenticated,
        retry: false,
    });
};
