// @ts-nocheck
import { type AnyType } from '../any';





export type ApiErrorPayload = {
    status: 'error';
    error: {




        statusCode: number;



        name: string;



        message?: string;



        data?: AnyType;
    };
};
