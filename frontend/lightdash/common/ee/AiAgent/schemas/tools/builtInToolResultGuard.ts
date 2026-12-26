// @ts-nocheck
import { type z } from 'zod';



export const makeBuiltInToolResultGuard =
    <Name extends string, Schema extends z.ZodType>(
        toolName: Name,
        metadataSchema: Schema,
    ) =>
    <T extends { toolType: string; toolName: string; metadata: unknown }>(
        result: T,
    ): result is T & {
        toolType: 'built-in';
        toolName: Name;
        metadata: z.infer<Schema>;
    } =>
        result.toolType === 'built-in' &&
        result.toolName === toolName &&
        metadataSchema.safeParse(result.metadata).success;
