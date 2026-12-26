// @ts-nocheck
import { z } from 'zod';

export type ToolSchemaBuilder<$Schema extends z.ZodRawShape = z.ZodRawShape> = {
    extend: <$Fields extends z.ZodRawShape>(
        fields: $Fields,
    ) => ToolSchemaBuilder<$Schema & $Fields>;
    withPagination: () => ToolSchemaBuilder<
        $Schema & { page: z.ZodNullable<z.ZodNumber> }
    >;
    build: () => z.ZodObject<$Schema>;
    schema: z.ZodObject<$Schema>;
};

const toolSchemaBuilder = <$Schema extends z.ZodRawShape>(
    schema: z.ZodObject<$Schema>,
): ToolSchemaBuilder<$Schema> => ({



    extend: <$Fields extends z.ZodRawShape>(fields: $Fields) =>
        toolSchemaBuilder(schema.extend(fields)) as ToolSchemaBuilder<
            $Schema & $Fields
        >,




    withPagination: () =>
        toolSchemaBuilder(
            schema.extend({

                page: z.coerce
                    .number()
                    .positive()
                    .nullable()
                    .describe(
                        'Paginate results starting at 1. Pass a positive number (e.g. 1), never NaN or the string "null".',
                    ),
            }),
        ) as ToolSchemaBuilder<$Schema & { page: z.ZodNullable<z.ZodNumber> }>,




    build: () => schema,




    schema,
});

function createToolSchema(): ReturnType<typeof toolSchemaBuilder<{}>> {
    return toolSchemaBuilder(z.object({}));
}

export { createToolSchema };
