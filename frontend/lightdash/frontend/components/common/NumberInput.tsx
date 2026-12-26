// @ts-nocheck
import {
    NumberInput as MantineNumberInput,
    type NumberInputProps as MantineNumberInputProps,
} from '@mantine/core';
import { handleNumberInputChange } from '../../utils/numberInputUtils';

export type NumberInputProps = Omit<
    MantineNumberInputProps,
    'onChange' | 'decimalScale'
> & {





    onNumberChange?: (value: number | undefined) => void;




    onChange?: MantineNumberInputProps['onChange'];




    decimalScale?: number | 'unlimited';
};


export const NumberInput = ({
    onNumberChange,
    onChange,
    decimalScale = 0,
    ...props
}: NumberInputProps) => (
    <MantineNumberInput
        decimalScale={decimalScale === 'unlimited' ? undefined : decimalScale}
        {...props}
        onChange={
            onChange ??
            handleNumberInputChange(
                (value) => onNumberChange?.(value),
                () => onNumberChange?.(undefined),
            )
        }
    />
);
