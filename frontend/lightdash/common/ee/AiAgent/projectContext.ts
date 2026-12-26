// @ts-nocheck
import betterAjvErrors from '@sidvind/better-ajv-errors';
import Ajv from 'ajv';
import AjvErrors from 'ajv-errors';
import * as yaml from 'js-yaml';
import { isMap, isSeq, parseDocument } from 'yaml';
import { z } from 'zod';
import lightdashProjectContextSchema from '../../schemas/json/lightdash-project-context-2.0.json';
import { ParseError } from '../../types/errors';
import assertUnreachable from '../../utils/assertUnreachable';





export const projectContextEntryKinds = ['definition', 'context'] as const;



export const PROJECT_CONTEXT_FILE_VERSION = 2;

export type AiProjectContextTypedObjectRef =
    | { type: 'explore'; name: string }
    | { type: 'field'; explore: string; fieldId: string };

export type AiProjectContextObjectRef = string | AiProjectContextTypedObjectRef;

export const aiProjectContextTypedObjectRefSchema: z.ZodType<AiProjectContextTypedObjectRef> =
    z.discriminatedUnion('type', [
        z
            .object({
                type: z.literal('explore'),
                name: z.string().min(1),
            })
            .strict(),
        z
            .object({
                type: z.literal('field'),
                explore: z.string().min(1),
                fieldId: z.string().min(1),
            })
            .strict(),
    ]);

export const aiProjectContextObjectRefSchema: z.ZodType<AiProjectContextObjectRef> =
    z.union([z.string().min(1), aiProjectContextTypedObjectRefSchema]);


export const getAiProjectContextObjectKey = (
    object: AiProjectContextTypedObjectRef,
): string => {
    switch (object.type) {
        case 'explore':
            return `explore:${object.name}`;
        case 'field':
            return `field:${object.explore}:${object.fieldId}`;
        default:
            return assertUnreachable(
                object,
                'Unknown AI project context object ref type',
            );
    }
};

const typedProjectContextObjectRefsSchema = z.array(
    aiProjectContextTypedObjectRefSchema,
);

const sanitizeLegacyProjectContextEntry = (entry: unknown): unknown => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return entry;
    }

    const sanitized = { ...entry } as Record<string, unknown>;
    if (
        !typedProjectContextObjectRefsSchema.safeParse(sanitized.objects)
            .success
    ) {
        sanitized.objects = [];
    }
    return sanitized;
};

const normalizeLegacyProjectContext = (loaded: unknown): unknown => {
    if (Array.isArray(loaded)) {
        return loaded.map(sanitizeLegacyProjectContextEntry);
    }
    if (typeof loaded !== 'object' || loaded === null) {
        return loaded;
    }

    const document = loaded as Record<string, unknown>;
    if (document.version !== 1 && document.version !== '1') {
        return loaded;
    }

    return {
        ...document,
        version: PROJECT_CONTEXT_FILE_VERSION,
        entries: Array.isArray(document.entries)
            ? document.entries.map(sanitizeLegacyProjectContextEntry)
            : document.entries,
    };
};

export const serializeAiProjectContextObjectRef = (
    ref: AiProjectContextObjectRef,
): string => {
    if (typeof ref === 'string') {
        return ref;
    }

    switch (ref.type) {
        case 'explore':
            return ref.name;
        case 'field':
            return `${ref.explore}\n${ref.fieldId}`;
        default:
            return assertUnreachable(
                ref,
                'Unknown AI project context object ref type',
            );
    }
};

export const formatAiProjectContextObjectRef = (
    ref: AiProjectContextObjectRef,
): string => {
    if (typeof ref === 'string') {
        return ref;
    }

    switch (ref.type) {
        case 'explore':
            return `explore "${ref.name}"`;
        case 'field':
            return `field "${ref.fieldId}" in explore "${ref.explore}"`;
        default:
            return assertUnreachable(
                ref,
                'Unknown AI project context object ref type',
            );
    }
};



export const projectContextEntrySchema = z.object({
    id: z.string().min(1),
    kind: z.enum(projectContextEntryKinds),
    content: z.string().min(1),
    terms: z.array(z.string()).default([]),
    objects: z.array(aiProjectContextObjectRefSchema).default([]),
});

export type ProjectContextEntry = z.infer<typeof projectContextEntrySchema>;





type ProjectContextFileEntry = Omit<
    ProjectContextEntry,
    'id' | 'terms' | 'objects'
> & {
    id?: string;
    terms?: string[];
    objects?: AiProjectContextObjectRef[];
    [key: string]: unknown;
};




export type ProjectContextWritebackEntry = {
    op: 'create' | 'update';
    id: string | null;
    kind: ProjectContextEntry['kind'];
    content: string;
    terms: string[];
    objects: AiProjectContextTypedObjectRef[];
};

const slugifyId = (value: string): string =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');






export const mergeProjectContextEntry = (
    existing: ProjectContextEntry[],
    judgeEntry: ProjectContextWritebackEntry,
): {
    entries: ProjectContextEntry[];
    entryId: string;
    op: 'create' | 'update';
} => {
    const ids = new Set(existing.map((e) => e.id));
    if (judgeEntry.op === 'update' && !judgeEntry.id) {
        throw new Error('Project context update requires an entry id');
    }

    let entryId: string;
    if (judgeEntry.id) {
        entryId = judgeEntry.id;
    } else {
        const base =
            slugifyId(judgeEntry.terms[0] ?? judgeEntry.content) ||
            judgeEntry.kind;
        entryId = base;
        let suffix = 1;
        while (ids.has(entryId)) {
            entryId = `${base}-${suffix}`;
            suffix += 1;
        }
    }

    const index = existing.findIndex((e) => e.id === entryId);
    const op: 'create' | 'update' = index >= 0 ? 'update' : 'create';
    const merged: ProjectContextEntry = {
        id: entryId,
        kind: judgeEntry.kind,
        content: judgeEntry.content,
        terms: judgeEntry.terms,
        objects: judgeEntry.objects,
    };

    const entries =
        index >= 0
            ? existing.map((e, i) => (i === index ? merged : e))
            : [...existing, merged];

    return { entries, entryId, op };
};




export const PROJECT_CONTEXT_FILE_HEADER = [
    '# What your AI agents read before they answer.',
    '# Add things here to teach them your terms and how your data fits together.',
    '# Merge a change to this file and your future answers get better.',
    '# Managed from the Reviews tab under Ask AI.',
].join('\n');

export const serializeProjectContextFile = (
    entries: ProjectContextEntry[],
): string => {
    if (entries.length === 0) {
        return '';
    }
    const body = yaml.dump(
        { version: PROJECT_CONTEXT_FILE_VERSION, entries },
        { lineWidth: -1 },
    );
    return `${PROJECT_CONTEXT_FILE_HEADER}\n${body}`;
};



const deriveEntryId = (
    entry: { id?: string; terms: string[]; content: string },
    used: Set<string>,
): string => {
    const base = entry.id ?? slugifyId(entry.terms[0] ?? entry.content);
    const fallback = base === '' ? 'entry' : base;
    let id = fallback;
    let suffix = 1;
    while (used.has(id)) {
        id = `${fallback}-${suffix}`;
        suffix += 1;
    }
    return id;
};






export const loadProjectContextFile = (
    yamlContents: string,
): ProjectContextEntry[] => {
    if (yamlContents.trim() === '') {
        return [];
    }

    let loaded: unknown;
    try {
        loaded = yaml.load(yamlContents);
    } catch (e) {
        throw new ParseError(
            `Invalid lightdash.project_context.yml: ${
                e instanceof Error ? e.message : 'failed to parse YAML'
            }`,
        );
    }

    const normalized = normalizeLegacyProjectContext(loaded);
    const ajv = new Ajv({
        coerceTypes: true,
        allErrors: true,
        allowUnionTypes: true,
    });
    AjvErrors(ajv);
    const validate = ajv.compile(lightdashProjectContextSchema);

    if (!validate(normalized)) {
        const errors = betterAjvErrors(
            lightdashProjectContextSchema,
            loaded,
            validate.errors || [],
            { indent: 2 },
        );
        throw new ParseError(
            `Invalid lightdash.project_context.yml with errors:\n${errors}`,
        );
    }

    const rawEntries = (
        Array.isArray(normalized)
            ? normalized
            : (normalized as { entries: unknown[] }).entries
    ) as ProjectContextFileEntry[];
    const entries: ProjectContextEntry[] = [];
    const usedIds = new Set<string>();
    for (const item of rawEntries) {
        const entry = { ...item };
        const explicitId = entry.id;
        const terms = entry.terms ?? [];
        const objects = entry.objects ?? [];
        delete entry.id;
        delete entry.global;

        const id = deriveEntryId(
            { id: explicitId, terms, content: entry.content },
            usedIds,
        );
        usedIds.add(id);
        entries.push({ ...entry, id, terms, objects });
    }
    return entries;
};










export const applyProjectContextWriteback = (
    existingContent: string,
    judgeEntry: ProjectContextWritebackEntry,
): {
    content: string;
    entryId: string;
    op: 'create' | 'update';


    upgradesFileToV2: boolean;
} => {
    const { entries, entryId, op } = mergeProjectContextEntry(
        loadProjectContextFile(existingContent),
        judgeEntry,
    );

    if (existingContent.trim() !== '') {
        const doc = parseDocument(existingContent);
        const entriesNode = doc.get('entries');
        if (
            doc.errors.length === 0 &&
            isSeq(entriesNode) &&
            doc.get('version') === PROJECT_CONTEXT_FILE_VERSION
        ) {
            const node = doc.createNode({
                id: entryId,
                kind: judgeEntry.kind,
                content: judgeEntry.content,
                terms: judgeEntry.terms,
                objects: judgeEntry.objects,
            });
            const index = entriesNode.items.findIndex(
                (item) => isMap(item) && item.get('id') === entryId,
            );
            if (index >= 0) {
                entriesNode.set(index, node);
            } else {
                entriesNode.add(node);
            }



            return {
                content: doc.toString({
                    lineWidth: 0,
                    flowCollectionPadding: false,
                }),
                entryId,
                op,
                upgradesFileToV2: false,
            };
        }
    }

    return {
        content: serializeProjectContextFile(entries),
        entryId,
        op,
        upgradesFileToV2: existingContent.trim() !== '',
    };
};
