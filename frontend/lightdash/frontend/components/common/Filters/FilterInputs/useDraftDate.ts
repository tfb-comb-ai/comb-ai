// @ts-nocheck
import { useState } from 'react';




export const useDraftDate = (
    value: Date | null,
): [Date | null, (date: Date | null) => void] => {
    const [draft, setDraft] = useState(value);
    const [prev, setPrev] = useState(value);

    if ((prev?.getTime() ?? null) !== (value?.getTime() ?? null)) {
        setPrev(value);
        setDraft(value);
    }

    return [draft, setDraft];
};
