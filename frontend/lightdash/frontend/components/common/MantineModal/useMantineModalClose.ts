// @ts-nocheck
import { createContext, useContext } from 'react';

type MantineModalCloseValue = {




    requestClose: () => void;
};

export const MantineModalContext = createContext<MantineModalCloseValue | null>(
    null,
);


export const useMantineModalClose = (): MantineModalCloseValue => {
    const context = useContext(MantineModalContext);
    if (!context) {
        throw new Error(
            'useMantineModalClose must be used inside a MantineModal',
        );
    }
    return context;
};
