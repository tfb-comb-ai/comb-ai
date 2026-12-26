// @ts-nocheck
import { type ScimSchemaType } from '..';
import { type ScimErrorPayload } from './types';

export class ScimError extends Error {




    scimType?: ScimErrorPayload['scimType'];







    schemas: ScimSchemaType.ERROR[];





    detail: string;





    status: string;

    constructor({
        detail,
        scimType,
        status,
    }: {
        detail: string;
        scimType?: ScimErrorPayload['scimType'];
        status: number;
    }) {
        super(detail);
        this.name = 'ScimError';
        this.scimType = scimType;
        this.schemas = [
            'urn:ietf:params:scim:api:messages:2.0:Error',
        ] as ScimSchemaType.ERROR[];
        this.detail = detail;
        this.status = status.toString();
    }


    toJSON(): ScimErrorPayload {
        return {
            ...(this.scimType && { scimType: this.scimType }),
            schemas: this.schemas,
            detail: this.detail,
            status: this.status,
        };
    }
}
